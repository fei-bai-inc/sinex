import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

void main() => runApp(const Directionality(
  textDirection: TextDirection.ltr,
  child: ColoredBox(
    color: Color(0xffffffff),
    child: SafeArea(child: Catalog()),
  ),
));

class Catalog extends StatefulWidget {
  const Catalog({super.key});
  @override
  State<Catalog> createState() => _CatalogState();
}

class _CatalogState extends State<Catalog> {
  final controller = ScrollController();
  int step = 0;
  int builds = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      SchedulerBinding.instance.scheduleFrameCallback(advance);
    });
  }

  void advance(Duration timestamp) {
    if (!mounted) return;
    if (step != 0) controller.jumpTo(step * 32.0);
    if (++step < 330) {
      SchedulerBinding.instance.scheduleFrameCallback(advance);
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (controller.offset != 10528 || builds < 200) {
          throw StateError('List did not reach the expected position');
        }
        print('PeerDone steps=$step offset=${controller.offset} builds=$builds');
      });
    }
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final pad = MediaQuery.sizeOf(context).width < 380 ? 14.0 : 22.0;
    return ColoredBox(
      color: const Color(0xfff5f7fb),
      child: ListView.builder(
        controller: controller,
        itemCount: 100000,
        itemExtent: 52,
        padding: EdgeInsets.only(left: pad, right: pad, top: pad + 126),
        addAutomaticKeepAlives: false,
        itemBuilder: (context, index) {
          builds++;
          return RecordCard(index + 1);
        },
      ),
    );
  }
}

class RecordCard extends StatelessWidget {
  final int n;
  const RecordCard(this.n, {super.key});
  static const base = TextStyle(
    fontFamily: 'Manrope',
    fontSize: 15,
    fontWeight: FontWeight.w400,
    color: Color(0xff606d83),
  );
  static final title = base.copyWith(
    fontWeight: FontWeight.w700,
    color: const Color(0xff141b2a),
  );

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(bottom: 2),
    padding: const EdgeInsets.symmetric(horizontal: 14),
    decoration: const BoxDecoration(
      color: Color(0xffffffff),
      borderRadius: BorderRadius.all(Radius.circular(8)),
    ),
    child: Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text('Record $n', style: title),
        Text('ID ${n.toString().padLeft(6, '0')}', style: base),
      ],
    ),
  );
}
