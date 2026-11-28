import com.android.aapt.Resources.ResourceTable;
import com.android.aapt.Resources.XmlElement;
import com.android.aapt.Resources.XmlNode;
import com.android.tools.build.bundletool.mergers.ResourceTableMerger;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Set;

class MergeResources {
    private static final String ANDROID = "http://schemas.android.com/apk/res/android";
    private static final Set<String> SPLIT_ATTRIBUTES =
        Set.of("requiredSplitTypes", "splitTypes", "isSplitRequired");
    private static final Set<String> SPLIT_METADATA = Set.of("com.android.vending.splits",
        "com.android.vending.splits.required", "com.android.vending.derived.apk.id");

    private static void makeStandalone(XmlElement.Builder element) {
        for (int i = element.getAttributeCount() - 1; i >= 0; i--) {
            var attr = element.getAttribute(i);
            if (attr.getNamespaceUri().equals(ANDROID) && SPLIT_ATTRIBUTES.contains(attr.getName())) {
                element.removeAttribute(i);
            }
        }

        for (int i = element.getChildCount() - 1; i >= 0; i--) {
            var child = element.getChildBuilder(i);
            if (!child.hasElement()) {
                continue;
            }
            var tag = child.getElementBuilder();
            if (tag.getName().equals("application")) {
                makeStandalone(tag);
            } else if (isSplitMetadata(tag)) {
                element.removeChild(i);
            }
        }
    }

    private static boolean isSplitMetadata(XmlElement.Builder tag) {
        if (!tag.getName().equals("meta-data")) {
            return false;
        }
        for (var attr : tag.getAttributeList()) {
            if (attr.getNamespaceUri().equals(ANDROID) && attr.getName().equals("name")) {
                return SPLIT_METADATA.contains(attr.getValue());
            }
        }
        return false;
    }

    public static void main(String[] args) throws Exception {
        try (var base = FileSystems.newFileSystem(Path.of(args[0]))) {
            var dex = Path.of(args[1]);
            Files.copy(dex, base.getPath("/" + dex.getFileName()), StandardCopyOption.REPLACE_EXISTING);
            Files.deleteIfExists(base.getPath("/stamp-cert-sha256"));

            var manifestFile = base.getPath("/AndroidManifest.xml");
            var manifest = XmlNode.parseFrom(Files.readAllBytes(manifestFile)).toBuilder();
            makeStandalone(manifest.getElementBuilder());
            Files.write(manifestFile, manifest.build().toByteArray());

            var tableFile = base.getPath("/resources.pb");
            var table = ResourceTable.parseFrom(Files.readAllBytes(tableFile));
            var merger = new ResourceTableMerger();
            for (int i = 2; i < args.length; i++) {
                try (var split = FileSystems.newFileSystem(Path.of(args[i]))) {
                    var splitTable =
                        ResourceTable.parseFrom(Files.readAllBytes(split.getPath("/resources.pb")));
                    table = merger.merge(table, splitTable);

                    var resources = split.getPath("/res");
                    if (Files.exists(resources)) {
                        try (var paths = Files.walk(resources)) {
                            for (var file : paths.filter(Files::isRegularFile).toList()) {
                                var destination = base.getPath(file.toString());
                                Files.createDirectories(destination.getParent());
                                Files.copy(file, destination);
                            }
                        }
                    }
                }
            }
            Files.write(tableFile, table.toByteArray());
        }
    }
}
