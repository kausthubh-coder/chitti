package dev.kausthubh.chitti.face

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ChittiFaceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ChittiFace")

    View(ChittiFaceView::class) {
      Events("onSeen")

      Prop("first") { view: ChittiFaceView, values: FloatArray -> view.start(values) }
      Prop("springs") { view: ChittiFaceView, springs: FloatArray -> view.springs = springs }
      Prop("shape") { view: ChittiFaceView, path: String -> view.drawing.setShape(path) }
      Prop("color") { view: ChittiFaceView, color: Int -> view.drawing.color = color }
      Prop("small") { view: ChittiFaceView, small: Boolean -> view.drawing.small = small }
      Prop("follows") { view: ChittiFaceView, part: String -> view.drawing.follows = part }
      Prop("marks") { view: ChittiFaceView, marks: List<Mark> -> view.drawing.setMarks(marks) }

      OnViewDidUpdateProps { view: ChittiFaceView -> view.invalidate() }

      AsyncFunction("aim") { view: ChittiFaceView, values: FloatArray, jump: Boolean -> view.aim(values, jump) }
    }
  }
}
