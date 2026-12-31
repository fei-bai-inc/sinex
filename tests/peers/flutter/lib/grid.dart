import 'package:flutter/widgets.dart';

void main() => runApp(const Directionality(
  textDirection: TextDirection.ltr,
  child: ColoredBox(
    color: Color(0xffffffff),
    child: SafeArea(child: TouchGrid()),
  ),
));

class TouchGrid extends StatefulWidget {
  const TouchGrid({super.key});
  @override
  State<TouchGrid> createState() => _TouchGridState();
}

class _TouchGridState extends State<TouchGrid> {
  int single = 0;
  int all = 0;
  late final defaults = List.generate(24, (i) => cell(i, 0));
  static const label = TextStyle(
    fontFamily: 'Manrope', fontSize: 15, fontWeight: FontWeight.w700, color: Color(0xff124538),
  );

  Widget block(String text, int color, [VoidCallback? tap]) {
    final content = Container(
      height: 44,
      decoration: BoxDecoration(color: Color(color), borderRadius: BorderRadius.circular(9)),
      alignment: Alignment.center,
      child: Text(text, style: tap == null ? label : label.copyWith(color: const Color(0xffffffff))),
    );
    return Expanded(child: tap == null ? content : GestureDetector(onTap: tap, child: content));
  }

  Widget cell(int index, int n) => block(
    (index * 200 + n).toString().padLeft(4, '0'),
    n.isOdd ? 0xffb7d6fa : 0xffe0f3ec,
  );

  void update(bool one) {
    setState(() {
      if (one) { single++; } else { all++; }
      for (var i = 0; i < (one ? 1 : 24); i++) {
        defaults[i] = cell(i, all + (i == 0 ? single : 0));
      }
    });
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(16),
    child: Column(
      spacing: 6,
      children: [
        for (int r = 0; r < 6; r++)
          Row(spacing: 6, children: defaults.sublist(r * 4, r * 4 + 4)),
        Row(spacing: 6, children: [
          block('Update 1', 0xff123e34, () => update(true)),
          block('Update 24', 0xff123e34, () => update(false)),
        ]),
      ],
    ),
  );
}
