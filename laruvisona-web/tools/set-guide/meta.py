import glob, pikepdf, sys
pdf=glob.glob(sys.argv[1]+'/LARU*.pdf')[0]
with pikepdf.open(pdf, allow_overwriting_input=True) as p:
    with p.open_metadata(set_pikepdf_as_editor=False) as m: m['dc:title']='LARU 法人向けセットのご案内'; m['dc:creator']=['株式会社LaruVisona']; m['dc:language']=['ja']
    p.docinfo['/Author']='株式会社LaruVisona'; p.docinfo['/Title']='LARU 法人向けセットのご案内'; p.docinfo['/Subject']='電話・チャット・ホームページ・SEO を、ひとつの契約で'
    p.Root.ViewerPreferences=pikepdf.Dictionary(DisplayDocTitle=True); p.Root.Lang='ja-JP'; p.save(pdf, linearize=True)
