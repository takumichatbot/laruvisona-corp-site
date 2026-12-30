# LARU アプリ（Android）の、コードの縮小（R8）の決まり。2026-12-30
# ・Capacitor の部品（@CapacitorPlugin の付いたクラスと、@PluginMethod）の残し方は、@capacitor/android が持っている（consumerProguardFiles）
#   このアプリの LaruDevice・laru-store・laru-keep も、同じ決まりで残る
# ・Google Play の課金・Firebase・AndroidX は、それぞれの部品が持っている決まりで残る
# ・ここに足すのは、エミュレーターで release を動かして、足りないと分かったものだけ

# 落ちた記録の行の番号を残す（ファイルの名前は隠す）。対応表（mapping）は aab に入る
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
