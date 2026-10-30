package dev.kausthubh.chitti.glass

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ChittiGlassModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ChittiGlass")

    View(ChittiGlassView::class) {
      Prop("blurTargetId") { view: ChittiGlassView, id: Int? -> view.setTargetId(id) }
      Prop("radius") { view: ChittiGlassView, v: Float -> view.radius = v }
      Prop("bezel") { view: ChittiGlassView, v: Float -> view.bezel = v }
      Prop("thickness") { view: ChittiGlassView, v: Float -> view.thickness = v }
      Prop("ior") { view: ChittiGlassView, v: Float -> view.ior = v }
      Prop("curve") { view: ChittiGlassView, v: Float -> view.curve = v }
      Prop("gain") { view: ChittiGlassView, v: Float -> view.gain = v }
      Prop("zoom") { view: ChittiGlassView, v: Float -> view.zoom = v }
      Prop("split") { view: ChittiGlassView, v: Float -> view.split = v }
      Prop("blur") { view: ChittiGlassView, v: Float -> view.blur = v }
      Prop("saturate") { view: ChittiGlassView, v: Float -> view.saturate = v }
      Prop("tint") { view: ChittiGlassView, v: Double -> view.tint = v.toLong().toInt() }
      Prop("edge") { view: ChittiGlassView, v: String -> view.edge = v }
      Prop("edgeSolid") { view: ChittiGlassView, v: Float -> view.edgeSolid = v }

      OnViewDidUpdateProps { view: ChittiGlassView -> view.invalidate() }
    }
  }
}
