# Задача 08. Берём 10 замеров датчика, считаем среднее и переводим в проценты:
# MIN → 0 %, MAX → 100 %, за пределами — обрезаем. Печатаем «Влажность: 57 %».
# ---------------- решение ----------------
import time
from machine import Pin, ADC

adc = ADC(Pin(34))
MIN, MAX = 0, 880          # калибровка: сухо и мокро

def average(n=10):
    s = 0
    for _ in range(n):
        s += adc.read()
        time.sleep_ms(5)
    return s // n

def percent(raw):
    p = (raw - MIN) * 100 // (MAX - MIN)
    return max(0, min(100, p))

while True:
    raw = average()
    print("raw:", raw, "Влажность:", percent(raw), "%")
    time.sleep(0.5)
