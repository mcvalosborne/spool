import Foundation
import Testing
@testable import SpoolCore

/// The "Your brand" background: built from the share site's colours and saved inside the project.
struct BrandBackgroundTests {
    @Test func hexHelpers() {
        #expect(Hex.normalised("#fa26a0") == "#FA26A0")
        #expect(Hex.normalised("f2a") == "#FF22AA")
        #expect(Hex.normalised("") == nil)
        #expect(Hex.normalised("#12345g") == nil)
        #expect(Hex.mix("#000000", "#FFFFFF", 0.5) == "#808080")
        #expect(Hex.mix("#102030", "#102030", 0.7) == "#102030")
        #expect(Hex.mix("#000000", "#FFFFFF", 2) == "#FFFFFF")
    }

    @Test func noAccentNoBrandBackground() {
        #expect(SiteBrand(name: "Acme", accent: "", background: "#FFFFFF").preset == nil)
        #expect(SiteBrand(name: "Acme", accent: "not a colour", background: "").preset == nil)
    }

    @Test func brandBackgroundUsesTheSiteColours() throws {
        let preset = try #require(SiteBrand(name: "Northlight", accent: "#5b4cf0", background: "#0e1020").preset)
        #expect(preset.id == BackgroundPreset.brandID)
        #expect(preset.name == "Northlight")
        #expect(preset.base.first == "#0E1020")
        #expect(preset.blobs.first == "#5B4CF0")
        #expect(preset.base.count == 2 && preset.blobs.count == 3)
        // Without a page colour it falls back to a dark wash of the accent.
        let dark = try #require(SiteBrand(name: "", accent: "#5B4CF0", background: "").preset)
        #expect(dark.name == "Your brand")
        #expect(dark.base.first == Hex.mix("#5B4CF0", "#0B0C10", 0.82))
    }

    @Test func projectKeepsItsBrandColours() throws {
        var style = Style()
        style.backgroundID = BackgroundPreset.brandID
        style.customBackground = CustomBackground(name: "Northlight", base: ["#0E1020", "#2E2A6A"], blobs: ["#5B4CF0"])
        let back = try JSONDecoder().decode(Style.self, from: JSONEncoder().encode(style))
        #expect(back == style)
        let resolved = BackgroundPreset.forStyle(back)
        #expect(resolved.base == ["#0E1020", "#2E2A6A"])
        #expect(resolved.blobs == ["#5B4CF0"])
    }

    @Test func brandWithoutSavedColoursFallsBack() {
        var style = Style()
        style.backgroundID = BackgroundPreset.brandID
        #expect(BackgroundPreset.forStyle(style).id == BackgroundPreset.all[0].id)
        style.backgroundID = "ember"
        #expect(BackgroundPreset.forStyle(style).id == "ember")
    }

    @Test func siteBrandIgnoresOtherFields() throws {
        let json = ##"{"name":"Acme","accent":"#FA26A0","background":"","text":"#111111","logo":"data:image/png;base64,AA","font":"inter","redirectRoot":false}"##
        let brand = try JSONDecoder().decode(SiteBrand.self, from: Data(json.utf8))
        #expect(brand == SiteBrand(name: "Acme", accent: "#FA26A0", background: ""))
    }
}
