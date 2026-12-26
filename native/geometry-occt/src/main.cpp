#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_GTransform.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepOffsetAPI_MakePipe.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GProp_GProps.hxx>
#include <Poly_Triangulation.hxx>
#include <Standard_Failure.hxx>
#include <TopAbs_Orientation.hxx>
#include <TopExp_Explorer.hxx>
#include <TopExp.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS_Edge.hxx>
#include <BRepAdaptor_Curve.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <Standard_Version.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Face.hxx>
#include <gp_Ax1.hxx>
#include <gp_Dir.hxx>
#include <gp_GTrsf.hxx>
#include <gp_Mat.hxx>
#include <gp_Pnt.hxx>
#include <gp_Trsf.hxx>
#include <gp_Vec.hxx>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cctype>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <limits>
#include <list>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

using json = nlohmann::json;

namespace {
constexpr std::size_t kMaxRequestBytes = 1024 * 1024;
constexpr std::size_t kMaxCacheEntries = 64;
constexpr std::size_t kMaxProfilePoints = 10000;
constexpr int kMaxRecipeDepth = 32;
constexpr double kMinLength = 1e-7;
constexpr double kMaxCoordinate = 1e9;
constexpr double kPi = 3.14159265358979323846;
const char* failureMessage(const Standard_Failure& error) {
#if OCC_VERSION_MAJOR >= 8
  return error.what();
#else
  return error.GetMessageString() ? error.GetMessageString() : "OCCT failure";
#endif
}
constexpr const char* kKernelVersion = "OCCT " OCC_VERSION_COMPLETE;
constexpr int kExactOperationVersion = 1;
const std::set<std::string> kExactOperations = {
    "offset", "shell", "chamfer", "fillet", "split", "trim", "intersect", "repair"};

class WorkerError : public std::runtime_error {
 public:
  WorkerError(std::string code, std::string message, std::string path = {})
      : std::runtime_error(std::move(message)), code_(std::move(code)), path_(std::move(path)) {}
  const std::string& code() const { return code_; }
  const std::string& path() const { return path_; }
 private:
  std::string code_;
  std::string path_;
};

[[noreturn]] void fail(const std::string& code, const std::string& message,
                       const std::string& path = {}) {
  throw WorkerError(code, message, path);
}

void requireObject(const json& value, const std::string& path) {
  if (!value.is_object()) fail("invalid_request", "expected an object", path);
}

void allowOnly(const json& value, std::initializer_list<const char*> allowed,
               const std::string& path) {
  requireObject(value, path);
  std::set<std::string> names;
  for (const char* name : allowed) names.emplace(name);
  for (const auto& [name, ignored] : value.items()) {
    (void)ignored;
    if (!names.count(name)) fail("unknown_field", "unknown field '" + name + "'", path + "/" + name);
  }
}

const json& required(const json& value, const char* name, std::string_view path) {
  const auto iterator = value.find(name);
  if (iterator == value.end()) fail("missing_field", "missing required field '" + std::string(name) + "'", std::string(path) + "/" + name);
  return *iterator;
}

std::string stringField(const json& value, const char* name, const std::string& path,
                        std::size_t maxLength = 128) {
  const json& field = required(value, name, path);
  if (!field.is_string()) fail("invalid_type", "expected a string", path + "/" + name);
  const std::string result = field.get<std::string>();
  if (result.empty() || result.size() > maxLength)
    fail("invalid_value", "string length is out of range", path + "/" + name);
  return result;
}

double finiteNumber(const json& value, const std::string& path) {
  if (!value.is_number()) fail("invalid_type", "expected a number", path);
  const double result = value.get<double>();
  if (!std::isfinite(result) || std::abs(result) > kMaxCoordinate)
    fail("invalid_value", "number must be finite and within supported range", path);
  return result;
}

std::array<double, 3> vector3(const json& value, const std::string& path) {
  if (!value.is_array() || value.size() != 3) fail("invalid_type", "expected a 3-element array", path);
  return {finiteNumber(value[0], path + "/0"), finiteNumber(value[1], path + "/1"),
          finiteNumber(value[2], path + "/2")};
}

void validateIdentifier(const std::string& value, const std::string& path) {
  if (value.size() > 128) fail("invalid_value", "identifier is too long", path);
  for (const unsigned char character : value) {
    if (!(std::isalnum(character) || character == '-' || character == '_' || character == '.' || character == ':'))
      fail("invalid_value", "identifier contains an unsupported character", path);
  }
}

TopoDS_Wire makeWire(const json& points, const std::string& path, std::size_t& pointCount) {
  if (!points.is_array() || points.size() < 3) fail("invalid_profile", "a loop requires at least three points", path);
  if (pointCount + points.size() > kMaxProfilePoints) fail("limit_exceeded", "profile point limit exceeded", path);
  pointCount += points.size();
  BRepBuilderAPI_MakePolygon polygon;
  std::vector<std::array<double, 3>> parsed;
  parsed.reserve(points.size());
  for (std::size_t index = 0; index < points.size(); ++index) {
    const auto point = vector3(points[index], path + "/" + std::to_string(index));
    if (!parsed.empty()) {
      const gp_Vec edge(gp_Pnt(parsed.back()[0], parsed.back()[1], parsed.back()[2]),
                        gp_Pnt(point[0], point[1], point[2]));
      if (edge.Magnitude() <= kMinLength)
        fail("invalid_profile", "adjacent profile points must be distinct", path + "/" + std::to_string(index));
    }
    parsed.push_back(point);
    polygon.Add(gp_Pnt(point[0], point[1], point[2]));
  }
  const gp_Vec closing(gp_Pnt(parsed.back()[0], parsed.back()[1], parsed.back()[2]),
                       gp_Pnt(parsed.front()[0], parsed.front()[1], parsed.front()[2]));
  if (closing.Magnitude() <= kMinLength)
    fail("invalid_profile", "do not repeat the first point at the end of a loop", path);
  polygon.Close();
  if (!polygon.IsDone()) fail("invalid_profile", "profile loop could not be constructed", path);
  return polygon.Wire();
}

TopoDS_Shape applyCanonicalTransform(TopoDS_Shape shape, const json& recipe, const std::string& path) {
  const auto scale = vector3(required(recipe, "scale", path), path + "/scale");
  for (std::size_t index = 0; index < scale.size(); ++index)
    if (scale[index] <= kMinLength) fail("invalid_transform", "scale components must be positive", path + "/scale/" + std::to_string(index));
  gp_GTrsf scaling;
  scaling.SetVectorialPart(gp_Mat(scale[0], 0, 0, 0, scale[1], 0, 0, 0, scale[2]));
  shape = BRepBuilderAPI_GTransform(shape, scaling, true).Shape();
  gp_Trsf rotation;
  rotation.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 1, 0)),
                       finiteNumber(required(recipe, "rotationY", path), path + "/rotationY"));
  shape = BRepBuilderAPI_Transform(shape, rotation, true).Shape();
  const auto translation = vector3(required(recipe, "translation", path), path + "/translation");
  gp_Trsf movement;
  movement.SetTranslation(gp_Vec(translation[0], translation[1], translation[2]));
  return BRepBuilderAPI_Transform(shape, movement, true).Shape();
}

TopoDS_Shape buildRecipe(const json& recipe, const std::string& path, int depth) {
  if (depth > kMaxRecipeDepth) fail("limit_exceeded", "recipe nesting limit exceeded", path);
  requireObject(recipe, path);
  const std::string kind = stringField(recipe, "kind", path, 32);
  TopoDS_Shape result;
  if (kind == "extrusion") {
    allowOnly(recipe, {"kind", "profile", "holes", "height"}, path);
    std::size_t pointCount = 0;
    BRepBuilderAPI_MakeFace face(makeWire(required(recipe, "profile", path), path + "/profile", pointCount));
    if (const auto holes = recipe.find("holes"); holes != recipe.end()) {
      if (!holes->is_array()) fail("invalid_type", "expected an array", path + "/holes");
      for (std::size_t index = 0; index < holes->size(); ++index) {
        TopoDS_Wire hole = makeWire((*holes)[index], path + "/holes/" + std::to_string(index), pointCount);
        hole.Reverse();
        face.Add(hole);
      }
    }
    if (!face.IsDone()) fail("invalid_profile", "profile face could not be constructed", path + "/profile");
    const double height = finiteNumber(required(recipe, "height", path), path + "/height");
    if (std::abs(height) <= kMinLength) fail("invalid_dimensions", "extrusion height is too small", path + "/height");
    result = BRepPrimAPI_MakePrism(face.Face(), gp_Vec(0, height, 0), true).Shape();
  } else if (kind == "edgeTreatment") {
    allowOnly(recipe, {"kind", "source", "operation", "distance", "corner"}, path);
    const auto& source = required(recipe, "source", path);
    const auto& corner = required(recipe, "corner", path);
    const auto operation = stringField(recipe, "operation", path, 16);
    const double distance = finiteNumber(required(recipe, "distance", path), path + "/distance");
    if (!source.is_object() || source.value("kind", "") != "extrusion" ||
        (operation != "chamfer" && operation != "fillet") || distance <= kMinLength)
      fail("invalid_edit", "Expected an extrusion and a positive fillet radius or chamfer setback", path);
    const auto& profile = required(source, "profile", path);
    if (!profile.is_array() || profile.size() > 256 || !corner.is_number_integer() ||
        corner < -1 || corner >= static_cast<int>(profile.size()))
      fail("invalid_edit", "Invalid corner or profile exceeds 256 corners", path);
    const auto shape = buildRecipe(source, path + "/source", depth + 1);
    const double height = source.at("height").get<double>();
    // Resolve using profile coordinates, independent of OCCT traversal order and hole edges.
    NCollection_IndexedMap<TopoDS_Shape, TopTools_ShapeMapHasher> edges;
    TopExp::MapShapes(shape, TopAbs_EDGE, edges);
    struct VerticalEdge { gp_Pnt base, top; TopoDS_Edge edge; };
    std::multimap<double, VerticalEdge> vertical;
    for (int j = 1; j <= edges.Extent(); ++j) {
      const auto edge = TopoDS::Edge(edges(j));
      BRepAdaptor_Curve curve(edge);
      auto a = curve.Value(curve.FirstParameter()), b = curve.Value(curve.LastParameter());
      if ((b.Y() - a.Y()) * height < 0) std::swap(a, b);
      if (std::abs(b.Y() - a.Y() - height) <= kMinLength)
        vertical.emplace(a.X(), VerticalEdge{a, b, edge});
    }
    std::vector<TopoDS_Edge> selected;
    for (int i = 0; i < static_cast<int>(profile.size()); ++i) {
      if (corner != -1 && corner != i) continue;
      const auto v = vector3(profile[i], path + "/source/profile");
      const gp_Pnt base(v[0], v[1], v[2]), top(v[0], v[1] + height, v[2]);
      const auto before = selected.size();
      const auto end = vertical.upper_bound(v[0] + kMinLength);
      for (auto it = vertical.lower_bound(v[0] - kMinLength); it != end; ++it) {
        const auto& candidate = it->second;
        if (candidate.base.IsEqual(base, kMinLength) && candidate.top.IsEqual(top, kMinLength))
          selected.push_back(candidate.edge);
      }
      if (selected.size() != before + 1) fail("invalid_edit", "Cannot identify a unique corner", path);
    }
    auto apply = [&](auto& builder) {
      for (const auto& edge : selected) builder.Add(distance, edge);
      builder.Build();
      if (!builder.IsDone()) fail("invalid_edit", "Edge treatment failed. Try a smaller distance.", path);
      result = builder.Shape();
    };
    if (operation == "fillet") {
      BRepFilletAPI_MakeFillet builder(shape);
      apply(builder);
    } else {
      BRepFilletAPI_MakeChamfer builder(shape);
      apply(builder);
    }
  } else if (kind == "revolve") {
    allowOnly(recipe, {"kind", "profile", "holes", "axisOrigin", "axisDirection", "angle"}, path);
    std::size_t pointCount = 0;
    BRepBuilderAPI_MakeFace face(makeWire(required(recipe, "profile", path), path + "/profile", pointCount));
    if (const auto holes = recipe.find("holes"); holes != recipe.end()) {
      if (!holes->is_array()) fail("invalid_type", "expected an array", path + "/holes");
      for (std::size_t index = 0; index < holes->size(); ++index) {
        TopoDS_Wire hole = makeWire((*holes)[index], path + "/holes/" + std::to_string(index), pointCount);
        hole.Reverse();
        face.Add(hole);
      }
    }
    if (!face.IsDone()) fail("invalid_profile", "profile face could not be constructed", path + "/profile");
    const auto origin = vector3(required(recipe, "axisOrigin", path), path + "/axisOrigin");
    const auto direction = vector3(required(recipe, "axisDirection", path), path + "/axisDirection");
    const gp_Vec axisVector(direction[0], direction[1], direction[2]);
    if (axisVector.Magnitude() <= kMinLength)
      fail("invalid_axis", "revolve axis direction is too small", path + "/axisDirection");
    const double angle = finiteNumber(required(recipe, "angle", path), path + "/angle");
    if (std::abs(angle) <= kMinLength || std::abs(angle) > 2.0 * kPi)
      fail("invalid_dimensions", "revolve angle must be in [-2pi, 2pi] and non-zero", path + "/angle");
    BRepPrimAPI_MakeRevol revolved(
        face.Face(),
        gp_Ax1(gp_Pnt(origin[0], origin[1], origin[2]), gp_Dir(axisVector)),
        angle,
        true);
    if (!revolved.IsDone()) fail("revolve_failed", "OCCT revolve failed", path);
    result = revolved.Shape();
  } else if (kind == "sweep") {
    allowOnly(recipe, {"kind", "profile", "path"}, path);
    std::size_t pointCount = 0;
    const TopoDS_Wire profile = makeWire(required(recipe, "profile", path), path + "/profile", pointCount);
    const json& pathPoints = required(recipe, "path", path);
    if (!pathPoints.is_array() || pathPoints.size() < 2)
      fail("invalid_path", "a sweep path requires at least two points", path + "/path");
    if (pointCount + pathPoints.size() > kMaxProfilePoints)
      fail("limit_exceeded", "profile point limit exceeded", path + "/path");
    BRepBuilderAPI_MakePolygon spine;
    std::optional<std::array<double, 3>> previous;
    for (std::size_t index = 0; index < pathPoints.size(); ++index) {
      const auto point = vector3(pathPoints[index], path + "/path/" + std::to_string(index));
      if (previous) {
        const gp_Vec edge(gp_Pnt((*previous)[0], (*previous)[1], (*previous)[2]), gp_Pnt(point[0], point[1], point[2]));
        if (edge.Magnitude() <= kMinLength)
          fail("invalid_path", "adjacent sweep path points must be distinct", path + "/path/" + std::to_string(index));
      }
      previous = point;
      spine.Add(gp_Pnt(point[0], point[1], point[2]));
    }
    if (!spine.IsDone()) fail("invalid_path", "sweep path could not be constructed", path + "/path");
    BRepOffsetAPI_MakePipe pipe(spine.Wire(), profile);
    pipe.Build();
    if (!pipe.IsDone()) fail("sweep_failed", "OCCT sweep failed", path);
    result = pipe.Shape();
  } else if (kind == "loft") {
    allowOnly(recipe, {"kind", "sections"}, path);
    const json& sections = required(recipe, "sections", path);
    if (!sections.is_array() || sections.size() < 2)
      fail("invalid_sections", "a loft requires at least two sections", path + "/sections");
    std::size_t pointCount = 0;
    std::optional<std::size_t> vertexCount;
    BRepOffsetAPI_ThruSections loft(true, false);
    for (std::size_t index = 0; index < sections.size(); ++index) {
      if (vertexCount && *vertexCount != sections[index].size())
        fail("invalid_sections", "loft sections require matching vertex counts", path + "/sections/" + std::to_string(index));
      vertexCount = sections[index].size();
      loft.AddWire(makeWire(sections[index], path + "/sections/" + std::to_string(index), pointCount));
    }
    loft.Build();
    if (!loft.IsDone()) fail("loft_failed", "OCCT loft failed", path);
    result = loft.Shape();
  } else if (kind == "transform") {
    allowOnly(recipe, {"kind", "source", "translation", "rotationY", "scale"}, path);
    result = applyCanonicalTransform(buildRecipe(required(recipe, "source", path), path + "/source", depth + 1), recipe, path);
  } else if (kind == "boolean") {
    allowOnly(recipe, {"kind", "operation", "left", "right"}, path);
    const std::string operation = stringField(recipe, "operation", path, 16);
    const TopoDS_Shape left = buildRecipe(required(recipe, "left", path), path + "/left", depth + 1);
    const TopoDS_Shape right = buildRecipe(required(recipe, "right", path), path + "/right", depth + 1);
    if (operation == "union") {
      BRepAlgoAPI_Fuse algorithm(left, right); algorithm.SetNonDestructive(true); algorithm.Build();
      if (algorithm.HasErrors()) fail("boolean_failed", "OCCT union failed", path);
      result = algorithm.Shape();
    } else if (operation == "subtract") {
      BRepAlgoAPI_Cut algorithm(left, right); algorithm.SetNonDestructive(true); algorithm.Build();
      if (algorithm.HasErrors()) fail("boolean_failed", "OCCT subtraction failed", path);
      result = algorithm.Shape();
    } else if (operation == "intersect") {
      BRepAlgoAPI_Common algorithm(left, right); algorithm.SetNonDestructive(true); algorithm.Build();
      if (algorithm.HasErrors()) fail("boolean_failed", "OCCT intersection failed", path);
      result = algorithm.Shape();
    } else fail("invalid_boolean", "operation must be union, subtract, or intersect", path + "/operation");
  } else {
    fail("unsupported_recipe", "unsupported recipe kind '" + kind + "'", path + "/kind");
  }
  if (result.IsNull()) fail("empty_result", "recipe produced no shape", path);
  if (result.IsNull() || !BRepCheck_Analyzer(result, true).IsValid())
    fail("invalid_result", "recipe produced an invalid B-rep", path);
  return result;
}

struct Properties {
  double volume = 0;
  double surfaceArea = 0;
  std::array<double, 3> center{};
  std::array<double, 6> bounds{};
  std::size_t faces = 0;
};

Properties propertiesFor(const TopoDS_Shape& shape) {
  Properties result;
  GProp_GProps volume;
  BRepGProp::VolumeProperties(shape, volume);
  result.volume = volume.Mass();
  const gp_Pnt center = volume.CentreOfMass();
  result.center = {center.X(), center.Y(), center.Z()};
  GProp_GProps surface;
  BRepGProp::SurfaceProperties(shape, surface);
  result.surfaceArea = surface.Mass();
  Bnd_Box box;
  BRepBndLib::Add(shape, box);
  if (box.IsVoid()) fail("empty_result", "shape has no bounds");
  box.Get(result.bounds[0], result.bounds[1], result.bounds[2], result.bounds[3], result.bounds[4], result.bounds[5]);
  for (TopExp_Explorer explorer(shape, TopAbs_FACE); explorer.More(); explorer.Next()) ++result.faces;
  if (!(result.volume > kMinLength * kMinLength * kMinLength) || result.faces == 0)
    fail("empty_result", "recipe produced no solid volume");
  return result;
}

json propertiesJson(const Properties& value) {
  return {{"volume", value.volume}, {"surfaceArea", value.surfaceArea},
          {"centerOfMass", value.center}, {"bounds", value.bounds}, {"faceCount", value.faces}};
}

struct CacheEntry {
  TopoDS_Shape shape;
  Properties properties;
  std::uint64_t revision = 0;
  std::list<std::string>::iterator lru;
};

struct Mesh {
  std::vector<double> positions;
  std::vector<double> normals;
  std::vector<std::uint32_t> indices;
  json faces = json::array();
};

std::string vertexKey(const gp_Pnt& point, const gp_Vec& normal) {
  std::ostringstream stream;
  stream << std::setprecision(17) << point.X() << ',' << point.Y() << ',' << point.Z() << ','
         << normal.X() << ',' << normal.Y() << ',' << normal.Z();
  return stream.str();
}

std::string stableFaceId(const TopoDS_Face& face) {
  Bnd_Box box;
  BRepBndLib::Add(face, box);
  double xMin, yMin, zMin, xMax, yMax, zMax;
  box.Get(xMin, yMin, zMin, xMax, yMax, zMax);
  GProp_GProps properties;
  BRepGProp::SurfaceProperties(face, properties);
  const gp_Pnt center = properties.CentreOfMass();
  std::ostringstream signature;
  signature << std::fixed << std::setprecision(9) << properties.Mass() << ',' << center.X() << ','
            << center.Y() << ',' << center.Z() << ',' << xMin << ',' << yMin << ',' << zMin << ','
            << xMax << ',' << yMax << ',' << zMax;
  std::uint64_t hash = 14695981039346656037ull;
  for (const unsigned char character : signature.str()) {
    hash ^= character;
    hash *= 1099511628211ull;
  }
  std::ostringstream token;
  token << "face-" << std::hex << std::setfill('0') << std::setw(16) << hash;
  return token.str();
}

Mesh tessellate(const TopoDS_Shape& shape, double linearDeflection, double angularDeflection,
                std::uint64_t revision) {
  if (!std::isfinite(linearDeflection) || linearDeflection <= 0 || linearDeflection > 1e6)
    fail("invalid_tessellation", "linearDeflection must be finite and positive", "/linearDeflection");
  if (!std::isfinite(angularDeflection) || angularDeflection <= 0 || angularDeflection > kPi)
    fail("invalid_tessellation", "angularDeflection must be in (0, pi]", "/angularDeflection");
  BRepMesh_IncrementalMesh mesher(shape, linearDeflection, false, angularDeflection, true);
  if (!mesher.IsDone()) fail("tessellation_failed", "OCCT meshing failed");
  Mesh mesh;
  std::unordered_map<std::string, std::uint32_t> vertices;
  std::size_t faceIndex = 0;
  for (TopExp_Explorer explorer(shape, TopAbs_FACE); explorer.More(); explorer.Next(), ++faceIndex) {
    const TopoDS_Face face = TopoDS::Face(explorer.Current());
    TopLoc_Location location;
    const auto& triangulation = BRep_Tool::Triangulation(face, location);
    const std::size_t rangeStart = mesh.indices.size();
    if (!triangulation.IsNull()) {
      const gp_Trsf transform = location.Transformation();
      for (int triangleIndex = 1; triangleIndex <= triangulation->NbTriangles(); ++triangleIndex) {
        int nodeIndices[3]{};
        triangulation->Triangle(triangleIndex).Get(nodeIndices[0], nodeIndices[1], nodeIndices[2]);
        if (face.Orientation() == TopAbs_REVERSED) std::swap(nodeIndices[1], nodeIndices[2]);
        gp_Pnt points[3] = {triangulation->Node(nodeIndices[0]).Transformed(transform),
                           triangulation->Node(nodeIndices[1]).Transformed(transform),
                           triangulation->Node(nodeIndices[2]).Transformed(transform)};
        gp_Vec normal = gp_Vec(points[0], points[1]).Crossed(gp_Vec(points[0], points[2]));
        if (normal.SquareMagnitude() <= 1e-24) continue;
        normal.Normalize();
        for (const gp_Pnt& point : points) {
          const std::string key = vertexKey(point, normal);
          const auto [iterator, inserted] = vertices.emplace(key, static_cast<std::uint32_t>(vertices.size()));
          if (inserted) {
            mesh.positions.insert(mesh.positions.end(), {point.X(), point.Y(), point.Z()});
            mesh.normals.insert(mesh.normals.end(), {normal.X(), normal.Y(), normal.Z()});
          }
          mesh.indices.push_back(iterator->second);
        }
      }
    }
    mesh.faces.push_back({{"topologyToken", "r" + std::to_string(revision) + ":f" + std::to_string(faceIndex)},
                          {"stableTopologyId", stableFaceId(face)},
                          {"indexStart", rangeStart}, {"indexCount", mesh.indices.size() - rangeStart}});
  }
  if (mesh.indices.empty()) fail("tessellation_failed", "shape produced no triangles");
  return mesh;
}

class Worker {
 public:
  json handle(const json& request) {
    requireObject(request, "");
    const json& protocol = required(request, "protocolVersion", "");
    if (!protocol.is_number_integer() || protocol.get<int>() != 2)
      fail("unsupported_protocol", "protocolVersion must be 2", "/protocolVersion");
    const std::string requestId = stringField(request, "requestId", "", 128);
    validateIdentifier(requestId, "/requestId");
    const std::string operation = stringField(request, "operation", "", 32);
    json response;
    if (operation == "health") response = health(request);
    else if (operation == "evaluate") response = evaluate(request);
    else if (operation == "tessellate") response = tessellateRequest(request);
    else if (operation == "release") response = release(request);
    else if (operation == "cancel") response = cancel(request);
    else if (operation == "validateExactOperation") response = validateExactOperation(request);
    else if (operation == "exactOperation") response = exactOperation(request);
    else if (operation == "reset") response = reset(request);
    else fail("unsupported_operation", "unsupported operation '" + operation + "'", "/operation");
    response["ok"] = true;
    response["protocolVersion"] = 2;
    response["requestId"] = requestId;
    return response;
  }

  std::size_t cacheSize() const { return cache_.size(); }

 private:
  std::map<std::string, CacheEntry> cache_;
  std::list<std::string> lru_;
  std::uint64_t nextRevision_ = 1;
  std::set<std::string> cancelled_;

  static void validatePolicy(const json& operation) {
    allowOnly(operation, {"id", "version", "kind", "inputBodyIds", "parameters", "tolerance", "budget"}, "/exactOperation");
    const json& version = required(operation, "version", "/exactOperation");
    if (!version.is_number_integer() || version.get<int>() != kExactOperationVersion)
      fail("unsupported_operation_version", "exact operation version must be 1", "/exactOperation/version");
    const std::string id = stringField(operation, "id", "/exactOperation");
    validateIdentifier(id, "/exactOperation/id");
    const std::string kind = stringField(operation, "kind", "/exactOperation", 32);
    if (!kExactOperations.count(kind)) fail("unsupported_exact_operation", "unsupported exact operation", "/exactOperation/kind");
    const json& inputs = required(operation, "inputBodyIds", "/exactOperation");
    if (!inputs.is_array() || inputs.empty()) fail("invalid_inputs", "at least one input body is required", "/exactOperation/inputBodyIds");
    for (std::size_t index = 0; index < inputs.size(); ++index) {
      if (!inputs[index].is_string()) fail("invalid_type", "input body ID must be a string", "/exactOperation/inputBodyIds/" + std::to_string(index));
      validateIdentifier(inputs[index].get<std::string>(), "/exactOperation/inputBodyIds/" + std::to_string(index));
    }
    requireObject(required(operation, "parameters", "/exactOperation"), "/exactOperation/parameters");
    const json& tolerance = required(operation, "tolerance", "/exactOperation");
    allowOnly(tolerance, {"model", "angular", "relative", "sewing"}, "/exactOperation/tolerance");
    for (const char* name : {"model", "angular", "relative", "sewing"})
      if (finiteNumber(required(tolerance, name, "/exactOperation/tolerance"), "/exactOperation/tolerance/" + std::string(name)) <= 0)
        fail("invalid_tolerance", "tolerances must be positive", "/exactOperation/tolerance/" + std::string(name));
    const json& budget = required(operation, "budget", "/exactOperation");
    allowOnly(budget, {"maxDurationMs", "maxOutputBytes", "maxSubshapes"}, "/exactOperation/budget");
    for (const char* name : {"maxDurationMs", "maxOutputBytes", "maxSubshapes"}) {
      const json& value = required(budget, name, "/exactOperation/budget");
      if (!value.is_number_unsigned() || value.get<std::uint64_t>() == 0)
        fail("invalid_budget", "budgets must be positive integers", "/exactOperation/budget/" + std::string(name));
    }
  }

  json validateExactOperation(const json& request) const {
    allowOnly(request, {"protocolVersion", "requestId", "operation", "exactOperation"}, "");
    validatePolicy(required(request, "exactOperation", ""));
    return {{"valid", true}, {"diagnostics", json::array()}, {"operationVersion", kExactOperationVersion}};
  }

  json cancel(const json& request) {
    allowOnly(request, {"protocolVersion", "requestId", "operation", "cancellationId"}, "");
    const std::string id = stringField(request, "cancellationId", "");
    validateIdentifier(id, "/cancellationId");
    cancelled_.insert(id);
    return {{"cancellationId", id}, {"cancelled", true}};
  }

  json exactOperation(const json& request) {
    allowOnly(request, {"protocolVersion", "requestId", "operation", "exactOperation", "bodyId",
                        "representation", "cancellationId"}, "");
    const json& contract = required(request, "exactOperation", "");
    validatePolicy(contract);
    const std::string bodyId = stringField(request, "bodyId", "");
    validateIdentifier(bodyId, "/bodyId");
    const std::string cancellationId = stringField(request, "cancellationId", "");
    validateIdentifier(cancellationId, "/cancellationId");
    if (cancelled_.erase(cancellationId)) fail("cancelled", "exact operation was cancelled", "/cancellationId");
    const std::string representation = stringField(request, "representation", "", 16);
    if (representation != "exact" && representation != "preview")
      fail("invalid_representation", "representation must be exact or preview", "/representation");
    const std::string kind = contract["kind"].get<std::string>();
    fail("exact_operation_not_implemented",
         "repository contract validated; native " + kind + " execution requires the qualified OCCT implementation",
         "/exactOperation/kind");
  }

  static std::pair<std::string, std::string> identity(const json& request) {
    const std::string bodyId = stringField(request, "bodyId", "");
    const std::string recipeHash = stringField(request, "recipeHash", "", 256);
    validateIdentifier(bodyId, "/bodyId");
    validateIdentifier(recipeHash, "/recipeHash");
    return {bodyId, recipeHash};
  }

  void touch(std::map<std::string, CacheEntry>::iterator entry) {
    lru_.erase(entry->second.lru);
    lru_.push_front(entry->first);
    entry->second.lru = lru_.begin();
  }

  json health(const json& request) const {
    allowOnly(request, {"protocolVersion", "requestId", "operation"}, "");
    return {{"status", "ready"}, {"kernelVersion", kKernelVersion},
            {"capabilities", {"extrusion", "revolve", "sweep", "loft", "holes", "edgeTreatment", "transforms", "union", "subtract", "intersect"}},
            {"limits", {{"maxRequestBytes", kMaxRequestBytes}, {"maxCacheEntries", kMaxCacheEntries},
                         {"maxRecipeDepth", kMaxRecipeDepth}, {"maxProfilePoints", kMaxProfilePoints}}},
            {"cacheEntries", cache_.size()}};
  }

  json evaluate(const json& request) {
    allowOnly(request, {"protocolVersion", "requestId", "operation", "bodyId", "recipeHash", "recipe", "tessellation"}, "");
    const auto [bodyId, recipeHash] = identity(request);
    const std::string key = bodyId + "\n" + recipeHash;
    if (auto iterator = cache_.find(key); iterator != cache_.end()) {
      touch(iterator);
      json response = {{"bodyId", bodyId}, {"recipeHash", recipeHash}, {"bodyRevision", iterator->second.revision},
                       {"cacheHit", true}, {"bounds", iterator->second.properties.bounds},
                       {"massProperties", propertiesJson(iterator->second.properties)}};
      if (request.contains("tessellation")) addMesh(response, request["tessellation"], iterator->second);
      return response;
    }
    const auto started = std::chrono::steady_clock::now();
    TopoDS_Shape shape = buildRecipe(required(request, "recipe", ""), "/recipe", 0);
    Properties properties = propertiesFor(shape);
    const std::uint64_t revision = nextRevision_++;
    lru_.push_front(key);
    cache_.emplace(key, CacheEntry{shape, properties, revision, lru_.begin()});
    while (cache_.size() > kMaxCacheEntries) {
      cache_.erase(lru_.back());
      lru_.pop_back();
    }
    const double elapsed = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
    json response = {{"bodyId", bodyId}, {"recipeHash", recipeHash}, {"bodyRevision", revision}, {"cacheHit", false},
                     {"bounds", properties.bounds}, {"massProperties", propertiesJson(properties)},
                     {"timingsMs", {{"evaluate", elapsed}}}};
    if (request.contains("tessellation")) addMesh(response, request["tessellation"], cache_.find(key)->second);
    return response;
  }

  static void addMesh(json& response, const json& settings, const CacheEntry& entry) {
    allowOnly(settings, {"linearDeflection", "angularDeflection"}, "/tessellation");
    const double linear = finiteNumber(required(settings, "linearDeflection", "/tessellation"), "/tessellation/linearDeflection");
    const double angular = finiteNumber(required(settings, "angularDeflection", "/tessellation"), "/tessellation/angularDeflection");
    const auto started = std::chrono::steady_clock::now();
    Mesh mesh = tessellate(entry.shape, linear, angular, entry.revision);
    const std::size_t vertices = mesh.positions.size() / 3;
    const std::size_t triangles = mesh.indices.size() / 3;
    response["positions"] = std::move(mesh.positions);
    response["normals"] = std::move(mesh.normals);
    response["indices"] = std::move(mesh.indices);
    response["faceRanges"] = std::move(mesh.faces);
    response["stats"] = {{"vertices", vertices}, {"triangles", triangles}, {"faces", entry.properties.faces}};
    response["timingsMs"]["tessellate"] =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
  }

  json tessellateRequest(const json& request) {
    allowOnly(request, {"protocolVersion", "requestId", "operation", "bodyId", "recipeHash", "tessellation"}, "");
    const auto [bodyId, recipeHash] = identity(request);
    const std::string key = bodyId + "\n" + recipeHash;
    auto iterator = cache_.find(key);
    if (iterator == cache_.end()) fail("body_not_found", "evaluate the body before tessellating it");
    touch(iterator);
    json response = {{"bodyId", bodyId}, {"recipeHash", recipeHash}, {"bodyRevision", iterator->second.revision},
                     {"bounds", iterator->second.properties.bounds},
                     {"massProperties", propertiesJson(iterator->second.properties)}};
    addMesh(response, required(request, "tessellation", ""), iterator->second);
    return response;
  }

  json release(const json& request) {
    allowOnly(request, {"protocolVersion", "requestId", "operation", "bodyId", "recipeHash"}, "");
    const std::string bodyId = stringField(request, "bodyId", "");
    validateIdentifier(bodyId, "/bodyId");
    std::optional<std::string> recipeHash;
    if (request.contains("recipeHash")) {
      recipeHash = stringField(request, "recipeHash", "", 256);
      validateIdentifier(*recipeHash, "/recipeHash");
    }
    std::size_t released = 0;
    for (auto iterator = cache_.begin(); iterator != cache_.end();) {
      const bool matches = iterator->first.rfind(bodyId + "\n", 0) == 0 &&
                           (!recipeHash || iterator->first == bodyId + "\n" + *recipeHash);
      if (matches) {
        lru_.erase(iterator->second.lru);
        iterator = cache_.erase(iterator);
        ++released;
      } else ++iterator;
    }
    return {{"released", released}, {"cacheEntries", cache_.size()}};
  }

  json reset(const json& request) {
    allowOnly(request, {"protocolVersion", "requestId", "operation"}, "");
    const std::size_t released = cache_.size();
    cache_.clear();
    lru_.clear();
    return {{"released", released}, {"cacheEntries", 0}};
  }
};

json errorResponse(const std::string& requestId, const std::string& code,
                   const std::string& message, const std::string& path = {}, bool recoverable = true) {
  json error = {{"code", code}, {"message", message}, {"recoverable", recoverable}};
  if (!path.empty()) error["path"] = path;
  json response = {{"ok", false}, {"protocolVersion", 2}, {"error", std::move(error)}};
  if (!requestId.empty()) response["requestId"] = requestId;
  return response;
}

std::string tentativeRequestId(const json& request) {
  if (request.is_object()) {
    const auto iterator = request.find("requestId");
    if (iterator != request.end() && iterator->is_string() && iterator->get_ref<const std::string&>().size() <= 128)
      return iterator->get<std::string>();
  }
  return {};
}

enum class ReadStatus { Line, End };
ReadStatus readBoundedLine(std::istream& input, std::string& line, bool& oversized) {
  line.clear();
  oversized = false;
  char character = 0;
  bool readAny = false;
  while (input.get(character)) {
    readAny = true;
    if (character == '\n') return ReadStatus::Line;
    if (character == '\r') continue;
    if (line.size() < kMaxRequestBytes) line.push_back(character);
    else oversized = true;
  }
  return readAny ? ReadStatus::Line : ReadStatus::End;
}

json v1Response(const json& request) {
  allowOnly(request, {"protocolVersion", "operation", "base", "cutter", "linearDeflection", "angularDeflection"}, "");
  if (stringField(request, "operation", "") != "boxCut") fail("unsupported_operation", "operation must be boxCut");
  const auto boxRecipe = [](const json& box, const std::string& path) {
    allowOnly(box, {"origin", "size"}, path);
    const auto origin = vector3(required(box, "origin", path), path + "/origin");
    const auto size = vector3(required(box, "size", path), path + "/size");
    for (std::size_t i = 0; i < 3; ++i)
      if (size[i] <= kMinLength) fail("invalid_dimensions", "box dimensions must be positive", path + "/size/" + std::to_string(i));
    const json extrusion = {{"kind", "extrusion"},
                            {"profile", {{0, 0, 0}, {size[0], 0, 0}, {size[0], 0, size[2]}, {0, 0, size[2]}}},
                            {"holes", json::array()}, {"height", size[1]}};
    return json{{"kind", "transform"}, {"source", extrusion}, {"translation", origin},
                {"rotationY", 0}, {"scale", {1, 1, 1}}};
  };
  const json recipe = {{"kind", "boolean"}, {"operation", "subtract"},
                       {"left", boxRecipe(required(request, "base", ""), "/base")},
                       {"right", boxRecipe(required(request, "cutter", ""), "/cutter")}};
  const auto started = std::chrono::steady_clock::now();
  const TopoDS_Shape shape = buildRecipe(recipe, "/recipe", 0);
  const Properties properties = propertiesFor(shape);
  const double booleanMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
  const auto meshStarted = std::chrono::steady_clock::now();
  Mesh mesh = tessellate(shape, finiteNumber(required(request, "linearDeflection", ""), "/linearDeflection"),
                         finiteNumber(required(request, "angularDeflection", ""), "/angularDeflection"), 0);
  const double meshMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - meshStarted).count();
  const std::size_t triangles = mesh.indices.size() / 3;
  return {{"ok", true}, {"protocolVersion", 1}, {"kernelVersion", kKernelVersion},
          {"timingsMs", {{"boolean", booleanMs}, {"tessellation", meshMs}}},
          {"positions", std::move(mesh.positions)}, {"normals", std::move(mesh.normals)}, {"indices", std::move(mesh.indices)},
          {"bounds", properties.bounds}, {"stats", {{"faces", properties.faces}, {"triangles", triangles},
                                                       {"volume", properties.volume}}}};
}

void expect(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error("self_test_failed: " + message);
}

template <typename Action>
void expectError(const std::string& code, Action action) {
  try { action(); }
  catch (const WorkerError& error) { expect(error.code() == code, "expected " + code + ", got " + error.code()); return; }
  throw std::runtime_error("self_test_failed: expected " + code);
}

int selfTest() {
  Worker worker;
  const json rawExtrusion = {{"kind", "extrusion"},
      {"profile", {{0, 0, 0}, {4, 0, 0}, {4, 0, 3}, {0, 0, 3}}},
      {"holes", {{{1, 0, 1}, {3, 0, 1}, {3, 0, 2}, {1, 0, 2}}}}, {"height", 2}};
  json edit = {{"kind", "edgeTreatment"}, {"source", rawExtrusion}, {"distance", 0.25},
               {"corner", 0}, {"operation", "chamfer"}};
  expect(std::abs(propertiesFor(buildRecipe(edit, "/recipe", 0)).volume - 19.9375) < 1e-6, "single chamfer");
  edit["corner"] = -1;
  edit["operation"] = "fillet";
  const double rounded = 20 - 8 * 0.25 * 0.25 * (1 - kPi / 4);
  expect(std::abs(propertiesFor(buildRecipe(edit, "/recipe", 0)).volume - rounded) < 1e-6, "outer fillets preserve hole");
  edit["source"]["height"] = -2;
  expect(std::abs(propertiesFor(buildRecipe(edit, "/recipe", 0)).volume - rounded) < 1e-6, "negative extrusion");
  edit["corner"] = 4;
  expectError("invalid_edit", [&] { buildRecipe(edit, "/recipe", 0); });
  const json extrusion = {{"kind", "transform"}, {"source", rawExtrusion}, {"translation", {2, 3, 4}},
                          {"rotationY", 0}, {"scale", {1, 1, 1}}};
  json evaluated = worker.handle({{"protocolVersion", 2}, {"requestId", "eval-1"}, {"operation", "evaluate"},
                                  {"bodyId", "body-a"}, {"recipeHash", "hash-a"}, {"recipe", extrusion}});
  expect(std::abs(evaluated["massProperties"]["volume"].get<double>() - 20.0) < 1e-7,
         "extrusion with hole volume");
  const auto revision = evaluated["bodyRevision"].get<std::uint64_t>();
  json cached = worker.handle({{"protocolVersion", 2}, {"requestId", "eval-2"}, {"operation", "evaluate"},
                               {"bodyId", "body-a"}, {"recipeHash", "hash-a"}, {"recipe", extrusion}});
  expect(cached["cacheHit"].get<bool>() && cached["bodyRevision"] == revision, "cache hit and stable revision");
  json mesh = worker.handle({{"protocolVersion", 2}, {"requestId", "mesh-1"}, {"operation", "tessellate"},
                             {"bodyId", "body-a"}, {"recipeHash", "hash-a"},
                             {"tessellation", {{"linearDeflection", 0.01}, {"angularDeflection", 0.35}}}});
  expect(!mesh["indices"].empty() && mesh["positions"].size() == mesh["normals"].size(), "valid indexed mesh");
  expect(mesh["faceRanges"][0]["topologyToken"].get<std::string>().rfind("r" + std::to_string(revision) + ":f", 0) == 0,
         "revision-scoped topology token");
  const std::string stableFace = mesh["faceRanges"][0]["stableTopologyId"].get<std::string>();
  worker.handle({{"protocolVersion", 2}, {"requestId", "reset-topology"}, {"operation", "reset"}});
  json regenerated = worker.handle({{"protocolVersion", 2}, {"requestId", "regen"}, {"operation", "evaluate"},
                                    {"bodyId", "body-a"}, {"recipeHash", "hash-a"}, {"recipe", extrusion},
                                    {"tessellation", {{"linearDeflection", 0.01}, {"angularDeflection", 0.35}}}});
  expect(regenerated["faceRanges"][0]["stableTopologyId"] == stableFace,
         "stable face identity across cache regeneration");
  for (const auto& index : mesh["indices"])
    expect(index.get<std::size_t>() < mesh["positions"].size() / 3, "mesh index bounds");

  const json shifted = {{"kind", "transform"}, {"source", rawExtrusion}, {"translation", {4, 3, 4}},
                        {"rotationY", 0}, {"scale", {1, 1, 1}}};
  const json booleanRecipe = {{"kind", "boolean"}, {"operation", "intersect"},
                              {"left", extrusion}, {"right", shifted}};
  json booleanResult = worker.handle({{"protocolVersion", 2}, {"requestId", "bool"}, {"operation", "evaluate"},
                                      {"bodyId", "body-b"}, {"recipeHash", "hash-b"}, {"recipe", booleanRecipe}});
  expect(booleanResult["massProperties"]["volume"].get<double>() > 0, "boolean intersection");
  const json revolve = {{"kind", "revolve"},
      {"profile", {{1, 0, 0}, {2, 0, 0}, {2, 1, 0}, {1, 1, 0}}},
      {"holes", json::array()}, {"axisOrigin", {0, 0, 0}},
      {"axisDirection", {0, 1, 0}}, {"angle", 2.0 * kPi}};
  json revolveResult = worker.handle({{"protocolVersion", 2}, {"requestId", "revolve"}, {"operation", "evaluate"},
                                      {"bodyId", "body-revolve"}, {"recipeHash", "hash-revolve"}, {"recipe", revolve}});
  expect(std::abs(revolveResult["massProperties"]["volume"].get<double>() - 3.0 * kPi) < 1e-6,
         "full revolve volume");
  expectError("invalid_axis", [&] {
    json invalidRevolve = revolve;
    invalidRevolve["axisDirection"] = {0, 0, 0};
    worker.handle({{"protocolVersion", 2}, {"requestId", "bad-axis"}, {"operation", "evaluate"},
                   {"bodyId", "body-bad-axis"}, {"recipeHash", "hash-bad-axis"}, {"recipe", invalidRevolve}});
  });
  expectError("unknown_field", [&] { worker.handle({{"protocolVersion", 2}, {"requestId", "bad"},
      {"operation", "health"}, {"extra", true}}); });
  expectError("body_not_found", [&] { worker.handle({{"protocolVersion", 2}, {"requestId", "missing"},
      {"operation", "tessellate"}, {"bodyId", "missing"}, {"recipeHash", "none"},
      {"tessellation", {{"linearDeflection", .01}, {"angularDeflection", .35}}}}); });
  json healthy = worker.handle({{"protocolVersion", 2}, {"requestId", "after-error"}, {"operation", "health"}});
  expect(healthy["ok"].get<bool>(), "continued service after recoverable error");
  const json exactContract = {{"id", "repair-1"}, {"version", 1}, {"kind", "repair"},
      {"inputBodyIds", {"body-a"}}, {"parameters", json::object()},
      {"tolerance", {{"model", 1e-6}, {"angular", 1e-9}, {"relative", 1e-9}, {"sewing", 1e-5}}},
      {"budget", {{"maxDurationMs", 30000u}, {"maxOutputBytes", 67108864u}, {"maxSubshapes", 100000u}}}};
  json validated = worker.handle({{"protocolVersion", 2}, {"requestId", "validate-exact"},
                                  {"operation", "validateExactOperation"}, {"exactOperation", exactContract}});
  expect(validated["valid"].get<bool>() && validated["operationVersion"] == 1,
         "versioned exact operation contract validation");
  worker.handle({{"protocolVersion", 2}, {"requestId", "cancel-exact"}, {"operation", "cancel"},
                 {"cancellationId", "cancel-1"}});
  expectError("cancelled", [&] { worker.handle({{"protocolVersion", 2}, {"requestId", "run-cancelled"},
      {"operation", "exactOperation"}, {"exactOperation", exactContract}, {"bodyId", "body-a"},
      {"representation", "exact"}, {"cancellationId", "cancel-1"}}); });
  json released = worker.handle({{"protocolVersion", 2}, {"requestId", "release"}, {"operation", "release"}, {"bodyId", "body-a"}});
  expect(released["released"].get<int>() == 1, "release body");
  worker.handle({{"protocolVersion", 2}, {"requestId", "reset"}, {"operation", "reset"}});
  expect(worker.cacheSize() == 0, "reset cache");
  std::cout << "geometry-occt self-test passed: protocol, extrusion/revolve, holes/transforms, booleans, fillets, chamfers, cache, mesh, exact contracts, cancellation, validation, recovery\n";
  return 0;
}
}  // namespace

int main(int argc, char** argv) {
  if (argc == 2 && std::string(argv[1]) == "--self-test") {
    try { return selfTest(); }
    catch (const Standard_Failure& error) { std::cerr << "OCCT self-test failure: " << failureMessage(error) << '\n'; }
    catch (const std::exception& error) { std::cerr << error.what() << '\n'; }
    return 1;
  }

  Worker worker;
  std::string line;
  bool oversized = false;
  while (readBoundedLine(std::cin, line, oversized) == ReadStatus::Line) {
    json response;
    std::string requestId;
    try {
      if (oversized) fail("request_too_large", "request exceeds " + std::to_string(kMaxRequestBytes) + " bytes");
      if (line.empty()) fail("invalid_json", "request line is empty");
      const json request = json::parse(line);
      requestId = tentativeRequestId(request);
      if (request.is_object() && request.value("protocolVersion", 0) == 1) response = v1Response(request);
      else response = worker.handle(request);
    } catch (const WorkerError& error) {
      response = errorResponse(requestId, error.code(), error.what(), error.path());
    } catch (const json::exception& error) {
      response = errorResponse(requestId, "invalid_json", error.what());
    } catch (const Standard_Failure& error) {
      response = errorResponse(requestId, "occt_failure", failureMessage(error));
    } catch (const std::exception& error) {
      response = errorResponse(requestId, "internal_error", error.what());
    }
    std::cout << response.dump() << '\n' << std::flush;
  }
  return 0;
}
