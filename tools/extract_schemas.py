#!/usr/bin/env python3
"""Authoritative Mule 4 schema extractor (pure Python stdlib, zero external deps).

Extracts exact XML attributes, required flags, enum choices, defaults, and descriptions from:
  1. Official Mule 4 Core / EE / Batch / TLS / API-Gateway XSDs (Anypoint Studio / ~/.m2)
  2. Connector JARs in generated/remote-jars/ and ~/.m2/repository:
     - META-INF/mule-*.xsd
     - META-INF/*-extension-descriptions.xml
     - Pure-Python JVM .class bytecode annotation parser (@Extension, @Xml, @Configuration,
       @Operations, @Sources, @Parameter, @ParameterGroup, @Optional, @Alias, @Summary, enums)

Used both at build time (writes catalog/schemas.json) and live by tools/serve.py (GET /api/schemas)
to introspect a project's pinned & custom/private ~/.m2 connector JARs on demand.
"""
import glob
import json
import os
import re
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, "catalog", "schemas.json")
XS = "{http://www.w3.org/2001/XMLSchema}"

SKIP_ATTRS = {
    "id", "doc:id", "doc:name", "xmlns", "xsi:schemaLocation", "name-ref",
    "abstract", "ref", "parent",
}

# Java parameter types injected by the Mule 4 runtime (not XML attributes)
RUNTIME_PARAM_PREFIXES = (
    "Lorg/mule/runtime/extension/api/runtime/",
    "Lorg/mule/runtime/api/component/",
    "Lorg/mule/runtime/api/event/",
    "Lorg/mule/runtime/api/message/",
    "Lorg/mule/runtime/api/metadata/",
    "Lorg/mule/runtime/api/scheduler/",
    "Lorg/mule/runtime/api/transformation/",
    "Lorg/mule/runtime/api/notification/",
    "Lorg/mule/runtime/api/lifecycle/",
    "Lorg/mule/runtime/api/connection/",
    "Lorg/mule/runtime/core/api/",
)

# Exact scalar/attribute Java descriptors allowed as inline XML attributes
SCALAR_DESCS = {
    "Z", "B", "C", "S", "I", "J", "F", "D",
    "Ljava/lang/String;", "Ljava/lang/Boolean;", "Ljava/lang/Integer;", "Ljava/lang/Long;",
    "Ljava/lang/Short;", "Ljava/lang/Double;", "Ljava/lang/Float;", "Ljava/lang/Number;",
    "Ljava/lang/CharSequence;", "Ljava/math/BigDecimal;", "Ljava/math/BigInteger;",
    "Ljava/util/concurrent/TimeUnit;", "Ljava/time/Duration;",
    "Lorg/mule/runtime/extension/api/runtime/parameter/Literal;",
    "Lorg/mule/runtime/extension/api/runtime/parameter/OutboundCorrelationStrategy;",
}

KNOWN_ENUMS = {
    "Ljava/util/concurrent/TimeUnit;": ["NANOSECONDS", "MICROSECONDS", "MILLISECONDS", "SECONDS", "MINUTES", "HOURS", "DAYS"],
    "Lorg/mule/runtime/extension/api/runtime/parameter/OutboundCorrelationStrategy;": ["AUTO", "ALWAYS", "NEVER"],
}

# Parameter names in *-extension-descriptions.xml that are Mule 4 XML child elements, not inline attributes
CHILD_ONLY_PARAMS = {
    "reconnectionStrategy", "streamingStrategy", "errorMappings", "redeliveryPolicy",
    "responseValidator", "poolingProfile", "expirationPolicy", "tlsContext",
    "body", "headers", "uriParams", "queryParams", "inputParameters", "bulkInputParameters",
    "parameterTypes", "inParameters", "outParameters", "inOutParameters",
    "customProperties", "connectionProperties", "requestHeaders", "responseHeaders",
    "flowListener", "notificationEmitter", "listenerInterceptors",
}


def hyphenize(name):
    if not name:
        return ""
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", name)
    s = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1-\2", s)
    return s.lower().replace("_", "-")


def clean_desc(text, limit=140):
    if not text:
        return ""
    s = re.sub(r"<[^>]+>", " ", str(text))
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > limit:
        s = s[: limit - 1].rstrip(" ,.;:") + "…"
    return s


def merge_attr(dst, name, info):
    if not name or name in SKIP_ATTRS or name.startswith("xmlns"):
        return
    cur = dst.setdefault(name, {})
    if info.get("req") and not cur.get("req"):
        cur["req"] = True
    if info.get("type") and not cur.get("type"):
        cur["type"] = info["type"]
    if info.get("enum") and not cur.get("enum"):
        cur["enum"] = info["enum"]
    if info.get("def") is not None and info.get("def") != "" and "def" not in cur:
        cur["def"] = str(info["def"])
    if info.get("desc") and not cur.get("desc"):
        cur["desc"] = clean_desc(info["desc"])


def merge_element(elements, key, attrs):
    if not key or not attrs:
        return
    ent = elements.setdefault(key, {"attrs": {}})
    for name, info in attrs.items():
        merge_attr(ent["attrs"], name, info)


# --------------------------------------------------------------------------- 1. XSD Parser

def _strip_ns(name):
    return name.split(":", 1)[-1] if name else ""


def _xsd_doc(el):
    for d in el.iter(f"{XS}documentation"):
        if d.text and d.text.strip():
            return clean_desc(d.text)
    return ""


def parse_xsd_bytes(xml_bytes, prefix, elements, shared_types=None):
    """Extracts element -> {attrs} from a Mule XSD, resolving complexType/simpleType inheritance."""
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return
    simple_types = dict((shared_types or {}).get("simple", {}))
    complex_types = dict((shared_types or {}).get("complex", {}))
    attr_groups = dict((shared_types or {}).get("attr_groups", {}))

    for st in root.findall(f"{XS}simpleType"):
        name = st.get("name")
        if name:
            simple_types[name] = st
    for ct in root.findall(f"{XS}complexType"):
        name = ct.get("name")
        if name:
            complex_types[name] = ct
    for ag in root.findall(f"{XS}attributeGroup"):
        name = ag.get("name")
        if name:
            attr_groups[name] = ag

    if shared_types is not None:
        shared_types["simple"] = simple_types
        shared_types["complex"] = complex_types
        shared_types["attr_groups"] = attr_groups

    def resolve_simple(st_el, depth=0):
        if st_el is None or depth > 6:
            return {}
        enums = [e.get("value") for e in st_el.findall(f".//{XS}enumeration") if e.get("value")]
        if enums:
            return {"enum": list(dict.fromkeys(enums))[:40]}
        for u in st_el.findall(f".//{XS}union"):
            mt = (u.get("memberTypes") or "").split()
            for t in mt:
                tn = _strip_ns(t)
                if tn in simple_types:
                    r = resolve_simple(simple_types[tn], depth + 1)
                    if r:
                        return r
        return {}

    def attr_info(a):
        info = {}
        if a.get("use") == "required":
            info["req"] = True
        if a.get("default") is not None:
            info["def"] = a.get("default")
        doc = _xsd_doc(a)
        if doc:
            info["desc"] = doc
        tname = _strip_ns(a.get("type") or "")
        if tname in ("boolean", "substitutableBoolean"):
            info["type"] = "bool"
        elif tname in ("int", "integer", "long", "positiveInteger", "nonNegativeInteger", "substitutableInt", "substitutableLong", "substitutablePortNumber"):
            info["type"] = "int"
        elif tname in simple_types:
            info.update(resolve_simple(simple_types[tname]))
        inline_st = a.find(f"{XS}simpleType")
        if inline_st is not None:
            info.update(resolve_simple(inline_st))
        return info

    def collect_ct(ct_el, seen=None):
        if ct_el is None:
            return {}
        seen = seen or set()
        out = {}
        for ext in ct_el.findall(f".//{XS}extension") + ct_el.findall(f".//{XS}restriction"):
            base = _strip_ns(ext.get("base") or "")
            if base and base in complex_types and base not in seen:
                seen.add(base)
                for k, v in collect_ct(complex_types[base], seen).items():
                    merge_attr(out, k, v)
        for agr in ct_el.findall(f".//{XS}attributeGroup"):
            ref = _strip_ns(agr.get("ref") or "")
            if ref and ref in attr_groups and ("ag:" + ref) not in seen:
                seen.add("ag:" + ref)
                for k, v in collect_ct(attr_groups[ref], seen).items():
                    merge_attr(out, k, v)
        for a in ct_el.findall(f"{XS}attribute") + ct_el.findall(f"{XS}complexContent/*/{XS}attribute") + ct_el.findall(f"{XS}simpleContent/*/{XS}attribute"):
            aname = a.get("name")
            if aname:
                merge_attr(out, aname, attr_info(a))
        return out

    def process_element(el):
        name = el.get("name")
        if not name or name.startswith("abstract"):
            return
        tname = _strip_ns(el.get("type") or "")
        attrs = {}
        if tname and tname in complex_types:
            attrs = collect_ct(complex_types[tname])
        inline_ct = el.find(f"{XS}complexType")
        if inline_ct is not None:
            for k, v in collect_ct(inline_ct).items():
                merge_attr(attrs, k, v)
        if attrs:
            merge_element(elements, f"{prefix}:{name}", attrs)

    for el in root.findall(f"{XS}element"):
        process_element(el)
    # Also pick up important nested elements like <when> inside <choice>
    for el in root.findall(f".//{XS}element"):
        if el.get("name") in ("when", "otherwise", "route", "set-payload", "set-variable", "set-attributes", "fixed-frequency", "cron", "step", "aggregator", "on-complete"):
            process_element(el)


# --------------------------------------------------------------------------- 2. Pure-Python JVM Bytecode Parser

def parse_classfile(data):
    """Parses a JVM .class file for class/field/method/parameter annotations and enum constants."""
    if len(data) < 24 or data[:4] != b"\xca\xfe\xba\xbe":
        return None
    pos = 8
    cp_count, = struct.unpack_from(">H", data, pos)
    pos += 2
    cp = [None] * cp_count
    i = 1
    try:
        while i < cp_count:
            tag = data[pos]
            pos += 1
            if tag == 1:
                ln, = struct.unpack_from(">H", data, pos)
                pos += 2
                cp[i] = ("utf8", data[pos:pos + ln].decode("utf-8", "replace"))
                pos += ln
            elif tag in (3, 4):
                val, = struct.unpack_from(">I", data, pos)
                pos += 4
                cp[i] = ("num", val)
            elif tag in (5, 6):
                pos += 8
                cp[i] = ("wide", 0)
                i += 1
            elif tag in (7, 8, 16, 19, 20):
                idx, = struct.unpack_from(">H", data, pos)
                pos += 2
                cp[i] = ("ref1", tag, idx)
            elif tag in (9, 10, 11, 12, 17, 18):
                a, b = struct.unpack_from(">HH", data, pos)
                pos += 4
                cp[i] = ("ref2", tag, a, b)
            elif tag == 15:
                pos += 3
                cp[i] = ("mh", 0)
            else:
                return None
            i += 1
    except struct.error:
        return None

    def utf(idx):
        e = cp[idx] if 0 < idx < cp_count else None
        return e[1] if e and e[0] == "utf8" else ""

    def cls_name(idx):
        e = cp[idx] if 0 < idx < cp_count else None
        return utf(e[2]) if e and e[0] == "ref1" else ""

    def read_elem_val(p):
        t = chr(data[p])
        p += 1
        if t in "BCDFIJSZs":
            idx, = struct.unpack_from(">H", data, p)
            p += 2
            if t == "s":
                return utf(idx), p
            e = cp[idx] if 0 < idx < cp_count else None
            if t == "Z" and e and e[0] == "num":
                return bool(e[1]), p
            return (e[1] if e else None), p
        if t == "e":
            _, ci = struct.unpack_from(">HH", data, p)
            p += 4
            return utf(ci), p
        if t == "c":
            ci, = struct.unpack_from(">H", data, p)
            p += 2
            return utf(ci), p
        if t == "@":
            ann, p = read_ann(p)
            return ann, p
        if t == "[":
            nv, = struct.unpack_from(">H", data, p)
            p += 2
            arr = []
            for _ in range(nv):
                v, p = read_elem_val(p)
                arr.append(v)
            return arr, p
        return None, p

    def read_ann(p):
        ti, npairs = struct.unpack_from(">HH", data, p)
        p += 4
        tname = utf(ti)
        vals = {}
        for _ in range(npairs):
            ni, = struct.unpack_from(">H", data, p)
            p += 2
            v, p = read_elem_val(p)
            vals[utf(ni)] = v
        return (tname, vals), p

    def read_attrs(p):
        ac, = struct.unpack_from(">H", data, p)
        p += 2
        res = {}
        for _ in range(ac):
            ni, alen = struct.unpack_from(">HI", data, p)
            p += 6
            aname = utf(ni)
            astart = p
            if aname == "RuntimeVisibleAnnotations":
                na, = struct.unpack_from(">H", data, p)
                p += 2
                anns = []
                for _ in range(na):
                    a, p = read_ann(p)
                    anns.append(a)
                res["anns"] = anns
            elif aname == "RuntimeVisibleParameterAnnotations":
                np_cnt = data[p]
                p += 1
                panns = []
                for _ in range(np_cnt):
                    na, = struct.unpack_from(">H", data, p)
                    p += 2
                    arr = []
                    for _ in range(na):
                        a, p = read_ann(p)
                        arr.append(a)
                    panns.append(arr)
                res["panns"] = panns
            elif aname == "MethodParameters":
                np_cnt = data[p]
                p += 1
                names = []
                for _ in range(np_cnt):
                    pni, _ = struct.unpack_from(">HH", data, p)
                    p += 4
                    names.append(utf(pni))
                res["pnames"] = names
            p = astart + alen
        return res, p

    try:
        acc, this_c, super_c = struct.unpack_from(">HHH", data, pos)
        pos += 6
        ic, = struct.unpack_from(">H", data, pos)
        pos += 2 + 2 * ic
        fc, = struct.unpack_from(">H", data, pos)
        pos += 2
        fields = []
        for _ in range(fc):
            facc, fni, fdi = struct.unpack_from(">HHH", data, pos)
            pos += 6
            fattrs, pos = read_attrs(pos)
            fields.append((facc, utf(fni), utf(fdi), fattrs))
        mc, = struct.unpack_from(">H", data, pos)
        pos += 2
        methods = []
        for _ in range(mc):
            macc, mni, mdi = struct.unpack_from(">HHH", data, pos)
            pos += 6
            mattrs, pos = read_attrs(pos)
            methods.append((macc, utf(mni), utf(mdi), mattrs))
        cattrs, pos = read_attrs(pos)
    except (struct.error, IndexError):
        return None
    return {
        "name": cls_name(this_c),
        "super": cls_name(super_c),
        "acc": acc,
        "fields": fields,
        "methods": methods,
        "attrs": cattrs,
    }


def parse_method_desc(desc):
    """Splits JVM method descriptor '(Ljava/lang/String;IZ)V' into ([param_types], return_type)."""
    if not desc.startswith("(") or ")" not in desc:
        return [], "V"
    pstr, ret = desc[1:].split(")", 1)
    out = []
    i = 0
    while i < len(pstr):
        arr = ""
        while i < len(pstr) and pstr[i] == "[":
            arr += "["
            i += 1
        if i >= len(pstr):
            break
        if pstr[i] == "L":
            end = pstr.find(";", i)
            if end < 0:
                break
            out.append(arr + pstr[i:end + 1])
            i = end + 1
        else:
            out.append(arr + pstr[i])
            i += 1
    return out, ret


def _ann_map(anns):
    return {a[0].split("/")[-1].rstrip(";"): a[1] for a in (anns or [])}


def _desc_to_cls(desc):
    if desc and desc.startswith("L") and desc.endswith(";"):
        return desc[1:-1]
    return ""


def extract_jar_schema(jar_path, known_prefix=None):
    """Extracts (prefix, elements_dict) from one Mule 4 connector JAR (XSD + descriptions XML + JVM bytecode)."""
    elements = {}
    prefix = known_prefix or ""
    try:
        z = zipfile.ZipFile(jar_path)
    except (OSError, zipfile.BadZipFile):
        return prefix, elements

    with z:
        names = z.namelist()
        # 1. Inspect Java bytecode classes (if present — thin remote-jars may only have XML)
        classes = {}
        enums = {}
        for n in names:
            if not n.endswith(".class"):
                continue
            c = parse_classfile(z.read(n))
            if not c or not c["name"]:
                continue
            classes[c["name"]] = c
            if c["acc"] & 0x4000:  # ACC_ENUM
                vals = [f[1] for f in c["fields"] if (f[0] & 0x4000) and not f[1].startswith("$")]
                if vals:
                    enums[c["name"]] = vals[:40]

        # Find @Xml prefix and extension metadata
        ext_classes = []
        for c in classes.values():
            am = _ann_map(c["attrs"].get("anns"))
            if "Xml" in am and am["Xml"].get("prefix") and not prefix:
                prefix = str(am["Xml"]["prefix"]).strip()
            if "Extension" in am or "Operations" in am or "Sources" in am or "Configuration" in am or "Configurations" in am:
                ext_classes.append(c)

        # Fallback prefix from XSD or descriptions XML filename
        desc_member = next((n for n in names if n.startswith("META-INF/") and n.endswith("-extension-descriptions.xml")), None)
        xsd_member = next((n for n in names if re.fullmatch(r"META-INF/mule-[^/]+\.xsd", n)), None)
        if not prefix and xsd_member:
            m = re.fullmatch(r"META-INF/mule-([^/]+)\.xsd", xsd_member)
            if m:
                prefix = m.group(1)
        if not prefix and desc_member:
            prefix = os.path.basename(desc_member).replace("-extension-descriptions.xml", "")
            # Common MuleSoft naming normalization
            if prefix == "database":
                prefix = "db"
            elif prefix == "azure-key-vault":
                prefix = "azure-key-vault"

        if not prefix:
            return "", elements

        def is_inline_attr_type(desc):
            if desc in SCALAR_DESCS or desc in KNOWN_ENUMS:
                return True
            if any(desc.startswith(p) for p in RUNTIME_PARAM_PREFIXES):
                return False
            return _desc_to_cls(desc) in enums

        def type_info(desc, am):
            info = {}
            if desc in ("Z", "Ljava/lang/Boolean;"):
                info["type"] = "bool"
            elif desc in ("I", "J", "S", "Ljava/lang/Integer;", "Ljava/lang/Long;", "Ljava/lang/Short;"):
                info["type"] = "int"
            elif desc in KNOWN_ENUMS:
                info["enum"] = KNOWN_ENUMS[desc]
            else:
                cname = _desc_to_cls(desc)
                if cname in enums:
                    info["enum"] = enums[cname]
            if "Optional" in am:
                dv = am["Optional"].get("defaultValue")
                if dv is not None and dv != "" and not isinstance(dv, (list, dict)):
                    info["def"] = str(dv)
            elif "ConfigOverride" in am or "Content" in am:
                pass  # @ConfigOverride inherits from config; @Content can be child element
            else:
                info["req"] = True
            if "Summary" in am and am["Summary"].get("value"):
                info["desc"] = str(am["Summary"]["value"])
            return info

        def collect_group_fields(cname, depth=0, seen=None):
            if not cname or cname not in classes or depth > 5:
                return {}
            seen = seen or set()
            if cname in seen:
                return {}
            seen.add(cname)
            c = classes[cname]
            out = {}
            if c["super"] in classes:
                for k, v in collect_group_fields(c["super"], depth + 1, seen).items():
                    merge_attr(out, k, v)
            for facc, fname, fdesc, fattrs in c["fields"]:
                if facc & 0x0008:  # static
                    continue
                am = _ann_map(fattrs.get("anns"))
                if "ParameterGroup" in am:
                    gcls = _desc_to_cls(fdesc)
                    for k, v in collect_group_fields(gcls, depth + 1, seen).items():
                        merge_attr(out, k, v)
                elif "Parameter" in am:
                    if not is_inline_attr_type(fdesc):
                        continue
                    aname = str(am.get("Alias", {}).get("value") or fname)
                    if aname in CHILD_ONLY_PARAMS:
                        continue
                    merge_attr(out, aname, type_info(fdesc, am))
            return out

        def collect_operations_class(cname):
            if cname not in classes:
                return
            c = classes[cname]
            for macc, mname, mdesc, mattrs in c["methods"]:
                if not (macc & 0x0001) or (macc & 0x0008) or (macc & 0x1000):  # public, non-static, non-synthetic
                    continue
                if mname in ("<init>", "<clinit>", "toString", "hashCode", "equals") or mname.startswith(("get", "set", "is", "lambda$")):
                    continue
                ptypes, ret_type = parse_method_desc(mdesc)
                pnames = mattrs.get("pnames") or [f"arg{i}" for i in range(len(ptypes))]
                panns = mattrs.get("panns") or [[] for _ in ptypes]
                mam = _ann_map(mattrs.get("anns"))
                if "Ignore" in mam:
                    continue
                # Must look like a Mule SDK operation (has @Config, @Connection, @ParameterGroup, @Optional, @Alias, @MediaType, or CompletionCallback)
                has_sdk = bool({"Alias", "MediaType", "DisplayName", "Summary", "Throws", "OutputResolver"} & set(mam)) or any(
                    bool({"Config", "Connection", "ParameterGroup", "Optional", "Content", "Alias", "Summary"} & set(_ann_map(pa)))
                    for pa in panns
                )
                if not has_sdk:
                    continue
                op_name = str(mam.get("Alias", {}).get("value") or hyphenize(mname))
                attrs = {}
                for idx, ptype in enumerate(ptypes):
                    pa = _ann_map(panns[idx] if idx < len(panns) else [])
                    pname = pnames[idx] if idx < len(pnames) else f"arg{idx}"
                    if "Config" in pa:
                        merge_attr(attrs, "config-ref", {"req": True, "desc": "Configuration reference for this operation"})
                        continue
                    if "Connection" in pa:
                        continue
                    if "ParameterGroup" in pa:
                        for k, v in collect_group_fields(_desc_to_cls(ptype)).items():
                            merge_attr(attrs, k, v)
                        continue
                    if not is_inline_attr_type(ptype):
                        continue
                    aname = str(pa.get("Alias", {}).get("value") or pname)
                    if aname in CHILD_ONLY_PARAMS:
                        continue
                    merge_attr(attrs, aname, type_info(ptype, pa))
                if ret_type != "V" or any("CompletionCallback" in pt for pt in ptypes):
                    merge_attr(attrs, "target", {"desc": "Variable name to store operation output instead of replacing payload"})
                    merge_attr(attrs, "targetValue", {"def": "#[payload]", "desc": "Expression evaluated to populate target variable"})
                if attrs:
                    merge_element(elements, f"{prefix}:{op_name}", attrs)

        def collect_source_class(cname):
            if cname not in classes:
                return
            c = classes[cname]
            am = _ann_map(c["attrs"].get("anns"))
            sname = str(am.get("Alias", {}).get("value") or hyphenize(cname.split("/")[-1]))
            attrs = {"config-ref": {"req": True, "desc": "Configuration reference for this source"}}
            for k, v in collect_group_fields(cname).items():
                merge_attr(attrs, k, v)
            merge_element(elements, f"{prefix}:{sname}", attrs)

        # Walk @Extension / @Configuration / @Operations / @Sources classes
        seen_ops, seen_srcs = set(), set()
        for c in ext_classes:
            am = _ann_map(c["attrs"].get("anns"))
            if "Configuration" in am:
                cname = hyphenize(str(am["Configuration"].get("name") or "config"))
                cfg_attrs = {"name": {"req": True, "desc": "Unique configuration identifier referenced by config-ref"}}
                for k, v in collect_group_fields(c["name"]).items():
                    merge_attr(cfg_attrs, k, v)
                merge_element(elements, f"{prefix}:{cname}", cfg_attrs)
            for oc in (am.get("Operations", {}).get("value") or []):
                cn = _desc_to_cls(oc)
                if cn and cn not in seen_ops:
                    seen_ops.add(cn)
                    collect_operations_class(cn)
            for sc in (am.get("Sources", {}).get("value") or []):
                cn = _desc_to_cls(sc)
                if cn and cn not in seen_srcs:
                    seen_srcs.add(cn)
                    collect_source_class(cn)

        # 2. Parse XSD if bundled inside connector JAR
        if xsd_member:
            parse_xsd_bytes(z.read(xsd_member), prefix, elements)

        # 3. Parse META-INF/*-extension-descriptions.xml (merges descriptions & params for all 41+ connectors)
        if desc_member:
            try:
                doc = ET.fromstring(z.read(desc_member))
                for section_tag, kind in (("operations", "operation"), ("sources", "source"), ("configs", "config")):
                    sec = doc.find(section_tag)
                    if sec is None:
                        continue
                    for item in sec.findall(kind):
                        raw_name = item.get("name")
                        if not raw_name:
                            continue
                        el_name = hyphenize(raw_name)
                        attrs = {}
                        params = item.find("parameters")
                        if params is not None:
                            for p in params.findall("parameter"):
                                pname = p.get("name")
                                if not pname or pname in CHILD_ONLY_PARAMS:
                                    continue
                                pdesc = clean_desc(p.findtext("description") or "")
                                info = {"desc": pdesc} if pdesc else {}
                                if pname == "config-ref" or (kind == "config" and pname == "name"):
                                    info["req"] = True
                                if re.search(r"\bAllowed values:\s*true,\s*false\b|\btrue or false\b", pdesc, re.I):
                                    info["type"] = "bool"
                                if pname.endswith("Unit") and "TimeUnit" in pdesc:
                                    info["enum"] = KNOWN_ENUMS["Ljava/util/concurrent/TimeUnit;"]
                                merge_attr(attrs, pname, info)
                        if attrs:
                            merge_element(elements, f"{prefix}:{el_name}", attrs)
            except ET.ParseError:
                pass

    return prefix, elements


# --------------------------------------------------------------------------- 3. Core / EE XSDs + Full Catalog Build

def extract_core_xsds(elements):
    """Extracts Core Mule 4, EE, Batch, TLS, and API-Gateway XSD schemas from Anypoint Studio / ~/.m2."""
    studio_roots = [
        "/Applications/AnypointStudio.app/Contents/Eclipse/plugins/org.mule.tooling.server.*/mule/lib/**/*.jar",
        os.path.expanduser("~/.m2/repository/org/mule/runtime/*/*/*.jar"),
        os.path.expanduser("~/.m2/repository/com/mulesoft/mule/runtime/*/*/*.jar"),
    ]
    jar_map = {}
    for pat in studio_roots:
        for jar in sorted(glob.glob(pat, recursive=True)):
            base = os.path.basename(jar)
            m = re.match(r"^(mule-(?:runtime(?:-ee)?-extension-model|module-autodiscovery))-", base)
            if m:
                jar_map[m.group(1)] = jar  # sorted keeps newest version

    shared = {}
    targets = [
        ("mule-runtime-extension-model", "META-INF/mule-core-common.xsd", "core"),
        ("mule-runtime-extension-model", "META-INF/mule-core.xsd", "core"),
        ("mule-runtime-extension-model", "META-INF/mule-tls.xsd", "tls"),
        ("mule-runtime-ee-extension-model", "META-INF/mule-ee.xsd", "ee"),
        ("mule-runtime-ee-extension-model", "META-INF/mule-batch.xsd", "batch"),
        ("mule-module-autodiscovery", "META-INF/mule-api-gateway.xsd", "api-gateway"),
    ]
    loaded = []
    for mod, xsd_path, prefix in targets:
        jar = jar_map.get(mod)
        if not jar:
            continue
        try:
            with zipfile.ZipFile(jar) as z:
                if xsd_path in z.namelist():
                    parse_xsd_bytes(z.read(xsd_path), prefix, elements, shared)
                    loaded.append(f"{prefix}:{os.path.basename(xsd_path)}")
        except (OSError, zipfile.BadZipFile):
            pass
    return loaded


def build_catalog():
    elements = {}
    core_loaded = extract_core_xsds(elements)

    # Known artifact -> prefix lookup from catalog/connectors.json so prefixes stay 100% consistent
    art_prefix = {}
    conn_path = os.path.join(ROOT, "catalog", "connectors.json")
    if os.path.isfile(conn_path):
        conn_data = json.load(open(conn_path, encoding="utf-8"))
        for pfx, meta in (conn_data.get("connectors") or {}).items():
            art = meta.get("artifact") or ""
            if art:
                stem = re.sub(r"-\d[\d.].*$", "", art)
                art_prefix[stem] = pfx

    # Scan generated/remote-jars + ~/.m2/repository mule-plugin JARs (skipping private/org-specific UUID groups for bundled catalog)
    jars = []
    for j in sorted(glob.glob(os.path.join(ROOT, "generated", "remote-jars", "*.jar"))):
        jars.append(j)
    for j in sorted(glob.glob(os.path.expanduser("~/.m2/repository/**/**/*-mule-plugin.jar"), recursive=True)):
        # Keep official MuleSoft / public community connectors in bundled catalog; private org JARs load live via /api/schemas
        rel = os.path.relpath(j, os.path.expanduser("~/.m2/repository"))
        first = rel.split(os.sep)[0]
        if re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", first, re.I):
            continue
        jars.append(j)

    # Pick latest version per artifact stem
    latest = {}
    for j in jars:
        stem = re.sub(r"-\d[\d.].*$", "", os.path.basename(j))
        # Prefer full ~/.m2 JAR over thin generated/remote-jars stub (has .class bytecode too!)
        prev = latest.get(stem)
        if not prev or (os.path.getsize(j) > os.path.getsize(prev)):
            latest[stem] = j

    prefixes = set()
    for stem, jar in sorted(latest.items()):
        pfx, el = extract_jar_schema(jar, known_prefix=art_prefix.get(stem))
        if pfx and el:
            prefixes.add(pfx)
            for k, v in el.items():
                merge_element(elements, k, v["attrs"])

    # Clean up empty entries, strip prose descriptions (keep only factual API signatures), & sort deterministically
    clean_elements = {}
    for k in sorted(elements):
        attrs = elements[k]["attrs"]
        if not attrs:
            continue
        clean_elements[k] = {
            "attrs": {
                ak: {fk: fv for fk, fv in attrs[ak].items() if fk != "desc"}
                for ak in sorted(attrs)
            }
        }

    out = {"version": 1, "elements": clean_elements}
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    size_kb = os.path.getsize(OUT_PATH) // 1024
    print(f"Core XSDs loaded: {core_loaded}")
    print(f"Connector prefixes extracted: {len(prefixes)}")
    print(f"Total element schemas: {len(clean_elements)} -> {OUT_PATH} ({size_kb} KB)")


if __name__ == "__main__":
    build_catalog()
