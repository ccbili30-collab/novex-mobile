import javax.xml.parsers.DocumentBuilderFactory
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.w3c.dom.Element

// Read the published licenses for the modules actually selected on the runtime classpath.
// A parent POM may supply the license (for example a Guava parent).
fun Element.child(name: String): Element? =
    (0 until childNodes.length).mapNotNull { childNodes.item(it) as? Element }
        .firstOrNull { it.tagName == name }

for (variant in listOf("debug", "release")) {
    val title = variant.replaceFirstChar { it.uppercaseChar() }
    val report = layout.buildDirectory.file("generated/notices/$variant/licenses/native.txt")
    val audit = tasks.register("collect${title}NativeNotices") {
        outputs.file(report)
        // Always check the currently selected modules, even after a version update.
        outputs.upToDateWhen { false }
        doLast {
            val runtime = configurations.getByName("${variant}RuntimeClasspath")
            val modules = runtime.resolvedConfiguration.resolvedArtifacts.map {
                val id = it.id.componentIdentifier as? ModuleComponentIdentifier
                    ?: error("缺少外部依赖的发布身份: ${it.id}")
                "${id.group}:${id.module}:${id.version}"
            }.distinct().sorted()
            val parser = DocumentBuilderFactory.newInstance().apply {
                setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            }.newDocumentBuilder()
            val cache = mutableMapOf<String, List<String>>()
            fun licenses(coordinate: String, ancestors: Set<String> = emptySet()): List<String> {
                cache[coordinate]?.let { return it }
                check(coordinate !in ancestors) { "父描述文件循环引用: $coordinate" }
                val dep = dependencies.create("$coordinate@pom")
                val pom = configurations.detachedConfiguration(dep).singleFile
                val root = parser.parse(pom).documentElement
                val entries = root.child("licenses")?.getElementsByTagName("license")
                val names = (0 until (entries?.length ?: 0)).map {
                    (entries!!.item(it) as Element).child("name")?.textContent?.trim().orEmpty()
                }
                val declared = if (names.isNotEmpty()) names else {
                    val parent = root.child("parent") ?: error("缺少依赖许可证: $coordinate")
                    licenses(listOf("groupId", "artifactId", "version").joinToString(":") {
                        parent.child(it)!!.textContent.trim()
                    }, ancestors + coordinate)
                }
                cache[coordinate] = declared
                return declared
            }
            // Accept the project’s permissive licenses; fail closed on a missing or unfamiliar grant.
            val apache = Regex("""(?:the )?apache(?: software)?(?: license)?[ ,v-]*(?:version\s*)?v?\s*2\.0""", RegexOption.IGNORE_CASE)
            val otherPermissive = setOf("mit", "mit license", "the mit license (mit)", "isc", "isc license",
                "bsd-2-clause", "bsd-3-clause", "bsd 2-clause license", "bsd 3-clause license", "0bsd")
            val lines = modules.map { id ->
                val names = licenses(id)
                check(names.all { apache.matches(it) || it.lowercase() in otherPermissive }) { "需要核对原生依赖许可证: $id $names" }
                "$id — ${names.joinToString()}"
            }
            report.get().asFile.apply {
                parentFile.mkdirs()
                writeText(lines.joinToString("\n", postfix = "\n"))
            }
        }
    }
    // Both the release lint model and the packaged assets read the generated notices.
    // Declare the shared prerequisite before any variant consumer can read that directory.
    tasks.matching { it.name == "pre${title}Build" }.configureEach { dependsOn(audit) }
}
