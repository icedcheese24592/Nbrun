"""آزمایش مترجم‌ها از سرورهای GitHub: هر مترجم را روی یک جمله‌ی عربی و یک جمله‌ی انگلیسی امتحان می‌کند و نتیجه را چاپ می‌کند."""
import config
import textutils

SAMPLES = [
    ("عربی", "عاجل | انفجار ضخم هز العاصمة بغداد وقال المتحدث الرسمي باسم الحكومة ان التحقيقات مستمرة"),
    ("انگلیسی", "Breaking: Iran International reports explosions near Isfahan, officials say."),
]

print("ترتیب مترجم‌ها:", config.TRANSLATE_PROVIDERS)
for label, sample in SAMPLES:
    print(f"\n=== متن {label}:\n{sample}\n")
    for line in textutils.test_providers(sample):
        print(line)
