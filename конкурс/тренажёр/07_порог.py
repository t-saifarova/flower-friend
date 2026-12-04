# Задача 07. Читаем аналоговый датчик. Если значение выше 2000 — светодиод горит,
# гаснет только когда значение опустится ниже 1800 (гистерезис, чтобы не мигал).
# Печатаем значение каждые 0,2 с.
# ---------------- решение ----------------
import time
from machine import Pin, ADC

led = Pin(0, Pin.OUT)
adc = ADC(Pin(34))

ON, OFF = 2000, 1800
state = False
while True:
    x = adc.read()
    if not state and x > ON:
        state = True
    elif state and x < OFF:
        state = False
    led.value(1 if state else 0)
    print(x, "ВКЛ" if state else "выкл")
    time.sleep(0.2)
