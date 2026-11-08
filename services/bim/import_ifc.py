"""Import a bounded, round-trippable IFC4 subset into a FORM/AI project."""

from __future__ import annotations

import json
import math
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element
import ifcopenshell.util.placement
import ifcopenshell.util.unit

MAX_IFC_BYTES = 128 * 1024 * 1024
MAX_ENTITIES = 250_000
MAX_PRODUCTS = 100_000
MAX_PROPERTY_SETS = 4_096
MAX_PROPERTIES_PER_SET = 256
MAX_PROPERTY_TEXT = 16_384
MAX_EXCHANGE_PAYLOAD_BYTES = 64 * 1024
MAX_CLASSIFICATIONS = 128
MAX_CLASSIFICATION_REFERENCES = 4096
MAX_CLASSIFICATION_ASSIGNMENTS_PER_ENTITY = 32
MAX_IMPORT_DIAGNOSTICS = 1000
MAX_RELATIONSHIPS = 50_000
MAX_SEMANTIC_ITEMS = 4_096
MAX_SEMANTIC_DEPTH = 12
MAX_SEMANTIC_TEXT = 2_048
MAX_SEMANTIC_PAYLOAD_BYTES = 512 * 1024
COLLECTIONS = {
    "wall": "walls",
    "slab": "slabs",
    "roof": "roofs",
    "opening": "openings",
    "room": "rooms",
    "stair": "stairs",
    "column": "columns",
    "beam": "beams",
    "directSolid": "directSolids",
    "componentInstance": "componentInstances",
}
TYPE_CLASSES = {
    "IfcWallType",
    "IfcSlabType",
    "IfcRoofType",
    "IfcDoorType",
    "IfcWindowType",
    "IfcColumnType",
    "IfcBeamType",
    "IfcStairType",
}


def property_value(value):
    value = value.wrappedValue if hasattr(value, "wrappedValue") else value
    return value if isinstance(value, (str, int, float, bool)) else str(value)


def stable_id(prefix, entity):
    source = getattr(entity, "GlobalId", None) or f"ifc-{entity.id()}"
    return f"{prefix}-{uuid.uuid5(uuid.NAMESPACE_URL, source).hex[:16]}"


def placement_matrix(product):
    if not product.ObjectPlacement:
        return None
    return ifcopenshell.util.placement.get_local_placement(product.ObjectPlacement)


def mesh_bounds(product, settings):
    try:
        shape = ifcopenshell.geom.create_shape(settings, product)
        vertices = shape.geometry.verts
    except (RuntimeError, ValueError):
        return None
    if not vertices:
        return None
    xs, ys, zs = vertices[0::3], vertices[1::3], vertices[2::3]
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


def dimensions(bounds):
    low, high = bounds
    return high[0] - low[0], high[1] - low[1], high[2] - low[2]


def material_name(product, fallback):
    material = ifcopenshell.util.element.get_material(product, should_skip_usage=True)
    name = (getattr(material, "Name", "") or "").lower()
    if "steel" in name or "metal" in name:
        return "steel" if fallback == "steel" else "concrete"
    if "wood" in name or "timber" in name:
        return "timber"
    if "concrete" in name or "cement" in name:
        return "concrete"
    return fallback


def local_axes(product):
    matrix = placement_matrix(product)
    if matrix is None:
        return (0.0, 0.0, 0.0), (1.0, 0.0)
    origin = (float(matrix[0][3]), float(matrix[1][3]), float(matrix[2][3]))
    direction = (float(matrix[0][0]), float(matrix[1][0]))
    length = math.hypot(*direction)
    return origin, (direction[0] / length, direction[1] / length) if length else (1.0, 0.0)


def standard_product(product, level_id, bounds, host_ids):
    ifc_class = product.is_a()
    entity_id = product.Tag or stable_id(ifc_class[3:].lower(), product)
    name = product.Name or entity_id
    type_id = None
    relating_type = ifcopenshell.util.element.get_type(product)
    if relating_type:
        type_id = relating_type.Tag or stable_id("type", relating_type)
    low, high = bounds
    size_x, size_y, size_z = dimensions(bounds)
    origin, axis = local_axes(product)
    length = max(size_x, size_y)
    item = {"id": entity_id, "name": name, "levelId": level_id}
    if type_id:
        item["typeId"] = type_id

    if ifc_class == "IfcWall":
        if length <= 1e-6 or size_z <= 1e-6:
            return None
        end = [origin[0] + axis[0] * length, 0, origin[1] + axis[1] * length]
        item.update({"start": [origin[0], 0, origin[1]], "end": end, "height": size_z,
                     "thickness": max(min(size_x, size_y), 0.01),
                     "material": material_name(product, "plaster")})
        return "walls", item
    if ifc_class == "IfcSlab" and getattr(product, "PredefinedType", None) != "ROOF":
        item.update({"start": [low[0], 0, low[1]], "end": [high[0], 0, high[1]],
                     "thickness": max(size_z, 0.01), "material": material_name(product, "concrete")})
        return "slabs", item
    if ifc_class == "IfcRoof":
        item.update({"start": [low[0], 0, low[1]], "end": [high[0], 0, high[1]],
                     "baseElevation": low[2], "thickness": max(min(size_z, 0.3), 0.01),
                     "rise": max(size_z, 0.01), "gableAxis": "x" if size_x >= size_y else "z",
                     "material": material_name(product, "timber")})
        return "roofs", item
    if ifc_class == "IfcSpace":
        boundary = [[low[0], 0, low[1]], [high[0], 0, low[1]],
                    [high[0], 0, high[1]], [low[0], 0, high[1]]]
        item.update({"signature": stable_id("space", product), "boundary": boundary,
                     "area": size_x * size_y, "perimeter": 2 * (size_x + size_y),
                     "finish": material_name(product, "plaster")})
        return "rooms", item
    if ifc_class == "IfcStair":
        riser_count = max(1, round(size_z / 0.175))
        item.update({"start": [low[0], 0, low[1]], "end": [high[0], 0, low[1]],
                     "width": max(size_y, 0.5), "height": max(size_z, 0.1),
                     "riserCount": riser_count, "treadDepth": max(size_x / riser_count, 0.1),
                     "material": material_name(product, "concrete"), "targetLevelId": level_id})
        return "stairs", item
    if ifc_class in ("IfcDoor", "IfcWindow"):
        relationships = getattr(product, "FillsVoids", ()) or ()
        host = None
        if relationships and relationships[0].RelatingOpeningElement.VoidsElements:
            host = relationships[0].RelatingOpeningElement.VoidsElements[0].RelatingBuildingElement
        host_id = host_ids.get(host.id()) if host else None
        if not host_id:
            return None
        item.update({"type": "door" if ifc_class == "IfcDoor" else "window",
                     "hostWallId": host_id, "offset": 0,
                     "width": float(product.OverallWidth or max(size_x, size_y, 0.1)),
                     "height": float(product.OverallHeight or max(size_z, 0.1)),
                     "sillHeight": 0 if ifc_class == "IfcDoor" else max(low[2], 0)})
        return "openings", item
    if ifc_class == "IfcColumn":
        item.update({"position": [(low[0] + high[0]) / 2, 0, (low[1] + high[1]) / 2],
                     "width": max(size_x, 0.01), "depth": max(size_y, 0.01),
                     "height": max(size_z, 0.01), "material": material_name(product, "concrete")})
        return "columns", item
    if ifc_class == "IfcBeam":
        item.update({"start": [origin[0], 0, origin[1]],
                     "end": [origin[0] + axis[0] * length, 0, origin[1] + axis[1] * length],
                     "width": max(min(size_x, size_y), 0.01), "depth": max(size_z, 0.01),
                     "elevation": low[2], "material": material_name(product, "steel")})
        return "beams", item
    return None


def exchange_data(product):
    pset = ifcopenshell.util.element.get_psets(
        product, psets_only=True, should_inherit=False
    ).get("Pset_FORMAIExchange")
    if not pset:
        return None
    entity_id = pset.get("EntityId")
    kind = pset.get("EntityKind")
    payload = pset.get("Payload")
    if not isinstance(entity_id, str) or not isinstance(kind, str) or not isinstance(payload, str):
        raise ValueError("Malformed Pset_FORMAIExchange")
    if len(payload.encode("utf-8")) > MAX_EXCHANGE_PAYLOAD_BYTES:
        raise ValueError(f"Exchange payload exceeds {MAX_EXCHANGE_PAYLOAD_BYTES} bytes")
    decoded = json.loads(payload)
    if not isinstance(decoded, dict):
        raise ValueError("Exchange payload must be an object")
    return entity_id, kind, decoded


def contained_level_id(product, levels_by_storey):
    if getattr(product, "ContainedInStructure", None):
        storey = product.ContainedInStructure[0].RelatingStructure
    elif product.is_a("IfcSpace") and product.Decomposes:
        storey = product.Decomposes[0].RelatingObject
    else:
        raise ValueError(f"{product.is_a()} {product.GlobalId} has no spatial container")
    if storey.id() not in levels_by_storey:
        raise ValueError(f"{product.is_a()} is not contained in a supported storey")
    return levels_by_storey[storey.id()]


def embedded_id(description, fallback):
    marker = "FORMAI_ID:"
    return description[len(marker):] if isinstance(description, str) and description.startswith(marker) else fallback


def classification_data(model):
    classification_entities = model.by_type("IfcClassification")
    reference_entities = model.by_type("IfcClassificationReference")
    if len(classification_entities) > MAX_CLASSIFICATIONS:
        raise ValueError(f"IFC classification count exceeds {MAX_CLASSIFICATIONS}")
    if len(reference_entities) > MAX_CLASSIFICATION_REFERENCES:
        raise ValueError(f"IFC classification reference count exceeds {MAX_CLASSIFICATION_REFERENCES}")
    classifications, references = [], []
    classification_ids = {}
    reference_ids = {}
    for entity in classification_entities:
        identity = embedded_id(entity.Description, stable_id("classification", entity))
        if identity in classification_ids.values():
            raise ValueError(f"Duplicate classification identity {identity}")
        classification_ids[entity.id()] = identity
        item = {"id": identity, "name": entity.Name}
        if entity.Source:
            item["source"] = entity.Source
        if entity.Edition:
            item["edition"] = entity.Edition
        classifications.append(item)
    for entity in reference_entities:
        source = entity.ReferencedSource
        classification_id = classification_ids.get(source.id()) if source and source.is_a("IfcClassification") else None
        if not classification_id:
            continue
        identity = embedded_id(entity.Description, stable_id("classification-reference", entity))
        if identity in reference_ids.values():
            raise ValueError(f"Duplicate classification reference identity {identity}")
        reference_ids[entity.id()] = identity
        references.append({"id": identity, "classificationId": classification_id,
                           "identification": entity.Identification or "Unidentified",
                           "name": entity.Name or entity.Identification or identity})
    return (sorted(classifications, key=lambda item: item["id"]),
            sorted(references, key=lambda item: item["id"]), reference_ids)


def assigned_classification_ids(product, reference_ids):
    result = []
    for relationship in getattr(product, "HasAssociations", ()) or ():
        if not relationship.is_a("IfcRelAssociatesClassification"):
            continue
        reference = relationship.RelatingClassification
        if reference and reference.is_a("IfcClassificationReference") and reference.id() in reference_ids:
            result.append(reference_ids[reference.id()])
    result = sorted(set(result))
    if len(result) > MAX_CLASSIFICATION_ASSIGNMENTS_PER_ENTITY:
        raise ValueError(f"Classification assignments for {product.GlobalId} exceed {MAX_CLASSIFICATION_ASSIGNMENTS_PER_ENTITY}")
    return result


def assigned_property_set_ids(product, property_ids_by_name):
    result = []
    for definition in product.IsDefinedBy:
        if not definition.is_a("IfcRelDefinesByProperties"):
            continue
        pset = definition.RelatingPropertyDefinition
        if pset.is_a("IfcPropertySet") and pset.Name != "Pset_FORMAIExchange":
            property_id = property_ids_by_name.get(pset.Name)
            if property_id:
                result.append(property_id)
    return sorted(set(result))


def validate_semantic_value(value, depth=0):
    if depth > MAX_SEMANTIC_DEPTH:
        raise ValueError(f"IFC semantics exceed maximum depth {MAX_SEMANTIC_DEPTH}")
    if isinstance(value, str):
        if len(value) > MAX_SEMANTIC_TEXT or "\x00" in value:
            raise ValueError(f"IFC semantic text exceeds {MAX_SEMANTIC_TEXT} characters")
    elif isinstance(value, list):
        if len(value) > MAX_SEMANTIC_ITEMS:
            raise ValueError(f"IFC semantic list exceeds {MAX_SEMANTIC_ITEMS} items")
        for item in value:
            validate_semantic_value(item, depth + 1)
    elif isinstance(value, dict):
        if len(value) > MAX_SEMANTIC_ITEMS:
            raise ValueError(f"IFC semantic object exceeds {MAX_SEMANTIC_ITEMS} fields")
        for key, item in value.items():
            if not isinstance(key, str) or not key or len(key) > 128:
                raise ValueError("IFC semantic field name is invalid")
            validate_semantic_value(item, depth + 1)
    elif value is not None and not isinstance(value, (bool, int, float)):
        raise ValueError("IFC semantic value has an unsupported type")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("IFC semantic number must be finite")


def extended_semantics(ifc_project):
    pset = ifcopenshell.util.element.get_psets(ifc_project, psets_only=True, should_inherit=False).get("Pset_FORMAIProjectSemantics")
    if not pset:
        return {}
    payload = pset.get("Payload")
    if not isinstance(payload, str) or len(payload.encode("utf-8")) > MAX_SEMANTIC_PAYLOAD_BYTES:
        raise ValueError("Malformed or oversized project semantic payload")
    value = json.loads(payload)
    if not isinstance(value, dict):
        raise ValueError("Project semantic payload must be an object")
    validate_semantic_value(value)
    relationship_count = sum(len(item) for item in value.values() if isinstance(item, list))
    if relationship_count > MAX_RELATIONSHIPS:
        raise ValueError(f"IFC semantic relations exceed {MAX_RELATIONSHIPS}")
    return value


def import_project(input_path: Path, output_path: Path) -> None:
    if not input_path.is_file() or input_path.stat().st_size > MAX_IFC_BYTES:
        raise ValueError("IFC file is missing or exceeds the 128 MiB limit")
    model = ifcopenshell.open(input_path)
    if model.schema != "IFC4":
        raise ValueError("Only IFC4 files are supported")
    if len(list(model)) > MAX_ENTITIES:
        raise ValueError("IFC exceeds the supported entity limit")

    projects = model.by_type("IfcProject")
    if len(projects) != 1:
        raise ValueError("IFC must contain exactly one project")
    ifc_project = projects[0]
    project_id = ifc_project.LongName or stable_id("project", ifc_project)

    storeys = model.by_type("IfcBuildingStorey")
    if not storeys:
        raise ValueError("IFC contains no building storeys")
    levels = []
    levels_by_storey = {}
    for index, storey in enumerate(storeys):
        level_id = storey.LongName or stable_id("level", storey)
        if any(level["id"] == level_id for level in levels):
            level_id = f"{level_id}-{index + 1}"
        level = {
            "id": level_id,
            "name": storey.Name or f"Level {index + 1}",
            "elevation": float(storey.Elevation or 0.0),
        }
        levels.append(level)
        levels_by_storey[storey.id()] = level_id
    levels.sort(key=lambda level: level["elevation"])
    classifications, classification_references, classification_reference_ids = classification_data(model)

    property_sets = []
    property_ids_by_name = {}
    source_property_sets = model.by_type("IfcPropertySet")
    if len(source_property_sets) > MAX_PROPERTY_SETS:
        raise ValueError(f"IFC property-set count exceeds {MAX_PROPERTY_SETS}")
    space_quantities = {}
    for quantity_set in model.by_type("IfcElementQuantity"):
        if quantity_set.Name != "Qto_SpaceBaseQuantities":
            continue
        values = {
            quantity.Name: property_value(
                quantity[3] if len(quantity) > 3 else None
            )
            for quantity in quantity_set.Quantities
            if quantity.is_a() in ("IfcQuantityArea", "IfcQuantityLength")
        }
        for relation in quantity_set.DefinesOccurrence or []:
            for product in relation.RelatedObjects:
                if product.is_a("IfcSpace"):
                    space_quantities[product.id()] = values
    for pset in source_property_sets:
        if pset.Name in ("Pset_FORMAIExchange", "Pset_FORMAIProjectSemantics", "Pset_SpaceCommon"):
            continue
        if len(pset.HasProperties) > MAX_PROPERTIES_PER_SET:
            raise ValueError(f"IFC property set {pset.Name} exceeds {MAX_PROPERTIES_PER_SET} properties")
        properties = {
            prop.Name: property_value(prop.NominalValue)
            for prop in pset.HasProperties
            if prop.is_a("IfcPropertySingleValue") and prop.NominalValue is not None
        }
        if any(len(str(value)) > MAX_PROPERTY_TEXT for value in properties.values()):
            raise ValueError(f"IFC property set {pset.Name} contains oversized text")
        existing_id = property_ids_by_name.get(pset.Name)
        if existing_id:
            existing = next(item for item in property_sets if item["id"] == existing_id)
            if existing["properties"] != properties:
                raise ValueError(f"Conflicting property sets named {pset.Name}")
            continue
        property_id = pset.Description or f"pset-{pset.GlobalId}"
        property_ids_by_name[pset.Name] = property_id
        property_sets.append({"id": property_id, "name": pset.Name, "properties": properties})

    bim_types = []
    type_ids_by_ifc_id = {}
    for entity in model.by_type("IfcTypeObject"):
        if entity.is_a() not in TYPE_CLASSES:
            continue
        entity_id = entity.Tag or stable_id("type", entity)
        layers = []
        material = ifcopenshell.util.element.get_material(entity, should_skip_usage=True)
        if material and material.is_a("IfcMaterialLayerSet"):
            layers = [
                {
                    "name": layer.Name or "Layer",
                    "thickness": float(layer.LayerThickness) / 1000,
                    "material": layer.Material.Name or "Unspecified",
                }
                for layer in material.MaterialLayers
            ]
        property_set_ids = sorted(
            {
                property_ids_by_name[pset.Name]
                for pset in entity.HasPropertySets or []
                if pset.is_a("IfcPropertySet") and pset.Name in property_ids_by_name
            }
        )
        bim_types.append(
            {
                "id": entity_id,
                "name": entity.Name or entity_id,
                "ifcClass": entity.is_a(),
                "layers": layers,
                "propertySetIds": property_set_ids,
            }
        )
        type_ids_by_ifc_id[entity.id()] = entity_id

    semantics = extended_semantics(ifc_project)
    if "spatialHierarchy" not in semantics:
        sites = model.by_type("IfcSite")
        buildings = model.by_type("IfcBuilding")
        semantics["spatialHierarchy"] = {
            "projectId": project_id,
            "site": {"id": sites[0].LongName or stable_id("site", sites[0]), "name": sites[0].Name or "Site"} if sites else {"id": "site", "name": "Site"},
            "building": {"id": buildings[0].LongName or stable_id("building", buildings[0]), "name": buildings[0].Name or "Building"} if buildings else {"id": "building", "name": "Building"},
            "storeyIds": [level["id"] for level in levels],
        }
    project = {
        "schemaVersion": 3,
        "id": project_id,
        "name": ifc_project.Name or "Imported IFC project",
        "units": "metric",
        "level": levels[0],
        "levels": levels,
        "activeLevelId": levels[0]["id"],
        "bimTypes": bim_types,
        "propertySets": property_sets,
        "classifications": classifications,
        "classificationReferences": classification_references,
        **semantics,
        "ifcImportDiagnostics": [],
        "walls": [], "slabs": [], "roofs": [], "openings": [], "rooms": [],
        "stairs": [], "grids": [], "columns": [], "beams": [],
        "directSolids": [], "componentDefinitions": [], "componentInstances": [],
        "dimensions": [], "annotations": [], "roomTags": [],
        "sectionCallouts": [], "sheets": [],
        "visualization": {
            "activeCameraId": "camera-default",
            "cameras": [{
                "id": "camera-default", "name": "Default perspective",
                "position": [12.5, 7.4, 14.5], "target": [0, 2.45, 0.15],
                "fieldOfView": 44,
            }],
            "environment": {
                "environmentAssetId": "farm-field-puresky",
                "rotation": 1.0681415022205298,
                "intensity": 0.85,
                "sunDirection": [-0.52, -0.78, -0.34],
                "sunIntensity": 2.2,
                "skyIntensity": 0.85,
                "exposure": 0,
            },
            "renderProfiles": [
                {
                    "id": "preview", "name": "Preview", "width": 960, "height": 540,
                    "sampleLimit": 16, "maxPathDepth": 6, "denoise": True,
                    "progressiveIntervalMs": 750, "backend": "auto",
                },
                {
                    "id": "final", "name": "Final", "width": 1920, "height": 1080,
                    "sampleLimit": 96, "maxPathDepth": 10, "denoise": True,
                    "progressiveIntervalMs": 1500, "backend": "auto",
                },
            ],
            "activeRenderProfileId": "preview",
            "materialBindings": [
                {"sourceMaterial": "plaster", "visualMaterialId": "plaster"},
                {"sourceMaterial": "concrete", "visualMaterialId": "concrete"},
                {"sourceMaterial": "timber", "visualMaterialId": "timber"},
                {"sourceMaterial": "steel", "visualMaterialId": "steel"},
            ],
            "lights": [],
            "assetInstances": [],
        },
        "updatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }

    seen_ids = set()
    imported_ifc_ids = set()
    candidates = []
    for collection_class in (
        "IfcWall", "IfcSlab", "IfcRoof", "IfcDoor", "IfcWindow", "IfcSpace",
        "IfcStair", "IfcColumn", "IfcBeam", "IfcGrid", "IfcBuildingElementProxy",
    ):
        candidates.extend(model.by_type(collection_class, include_subtypes=False))
    candidates.sort(key=lambda product: (product.is_a(), product.GlobalId or "", product.id()))
    if len(candidates) > MAX_PRODUCTS:
        raise ValueError(f"IFC product count exceeds {MAX_PRODUCTS}")
    for product in candidates:
        data = exchange_data(product)
        if data is None:
            continue
        imported_ifc_ids.add(product.id())
        entity_id, kind, payload = data
        if kind == "gridGroup":
            level_id = contained_level_id(product, levels_by_storey)
            for axis in payload.get("axes", []):
                axis = dict(axis)
                axis["levelId"] = level_id
                if axis.get("id") in seen_ids:
                    raise ValueError(f"Duplicate entity identity {axis.get('id')}")
                seen_ids.add(axis.get("id"))
                project["grids"].append(axis)
            continue
        collection = COLLECTIONS.get(kind)
        if collection is None:
            raise ValueError(f"Unsupported exchange entity kind {kind}")
        if entity_id in seen_ids:
            raise ValueError(f"Duplicate entity identity {entity_id}")
        seen_ids.add(entity_id)
        definition = payload.pop("__definition", None)
        item = {"id": entity_id, "name": product.Name or entity_id, **payload}
        item["levelId"] = contained_level_id(product, levels_by_storey)
        if kind == "componentInstance":
            if not isinstance(definition, dict) or definition.get("id") != item.get("definitionId"):
                raise ValueError(f"Component instance {entity_id} has inconsistent definition data")
            existing = next((value for value in project["componentDefinitions"] if value["id"] == definition["id"]), None)
            if existing is not None and existing != definition:
                raise ValueError(f"Conflicting component definition {definition['id']}")
            if existing is None:
                project["componentDefinitions"].append(definition)
        relating_type = ifcopenshell.util.element.get_type(product)
        if relating_type and relating_type.id() in type_ids_by_ifc_id:
            item["typeId"] = type_ids_by_ifc_id[relating_type.id()]
        instance_psets = assigned_property_set_ids(product, property_ids_by_name)
        if instance_psets:
            item["propertySetIds"] = instance_psets
        classification_ids = assigned_classification_ids(product, classification_reference_ids)
        if classification_ids:
            item["classificationReferenceIds"] = classification_ids
        project[collection].append(item)

    settings = ifcopenshell.geom.settings()
    settings.set(settings.USE_WORLD_COORDS, True)
    host_ids = {
        wall.id(): wall.Tag or stable_id("wall", wall)
        for wall in model.by_type("IfcWall", include_subtypes=False)
    }
    for product in candidates:
        if product.id() in imported_ifc_ids or product.is_a() == "IfcGrid":
            continue
        try:
            level_id = contained_level_id(product, levels_by_storey)
        except ValueError:
            continue
        bounds = mesh_bounds(product, settings)
        if bounds is None:
            continue
        converted = standard_product(product, level_id, bounds, host_ids)
        if converted is None:
            if product.is_a() == "IfcBuildingElementProxy":
                diagnostics = project["ifcImportDiagnostics"]
                if len(diagnostics) >= MAX_IMPORT_DIAGNOSTICS:
                    raise ValueError(f"IFC import diagnostics exceed {MAX_IMPORT_DIAGNOSTICS}")
                entity_id = product.Tag or stable_id("proxy", product)
                diagnostics.append({
                    "code": "UNSUPPORTED_PROXY_GEOMETRY",
                    "severity": "warning",
                    "entityId": entity_id,
                    "message": f"IfcBuildingElementProxy {entity_id} was skipped because it has no FORM/AI exchange data",
                })
            continue
        collection, item = converted
        if item["id"] in seen_ids:
            item["id"] = f"{item['id']}-{product.id()}"
        relating_type = ifcopenshell.util.element.get_type(product)
        if relating_type and relating_type.id() in type_ids_by_ifc_id:
            item["typeId"] = type_ids_by_ifc_id[relating_type.id()]
        instance_psets = assigned_property_set_ids(product, property_ids_by_name)
        if instance_psets:
            item["propertySetIds"] = instance_psets
        classification_ids = assigned_classification_ids(product, classification_reference_ids)
        if classification_ids:
            item["classificationReferenceIds"] = classification_ids
        seen_ids.add(item["id"])
        project[collection].append(item)

    opening_ids = {item["id"] for item in project["openings"]}
    for filling in (*model.by_type("IfcDoor"), *model.by_type("IfcWindow")):
        filling_id = filling.Tag or stable_id(filling.is_a()[3:].lower(), filling)
        if filling_id not in opening_ids:
            continue
        if not filling.FillsVoids or not filling.FillsVoids[0].RelatingOpeningElement.VoidsElements:
            raise ValueError(f"Hosted opening {filling_id} lacks a valid void relationship")
        host = filling.FillsVoids[0].RelatingOpeningElement.VoidsElements[0].RelatingBuildingElement
        item = next(item for item in project["openings"] if item["id"] == filling_id)
        expected_host = host.Tag or stable_id("wall", host)
        if item.get("hostWallId") != expected_host:
            raise ValueError(f"Hosted opening {filling_id} host identity is inconsistent")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(project, indent=2), encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: import_ifc.py <input.ifc> <project.json>")
    import_project(Path(sys.argv[1]), Path(sys.argv[2]))
