# Задача 11. Если датчик 3 замера ПОДРЯД показывает больше 2500 — включается зуммер
# (писк 1000 Гц) и светодиод. Кнопка выключает тревогу.
# ---------------- решение ----------------
import time
from machine import Pin, ADC, PWM

adc = ADC(Pin(34))
led = Pin(0, Pin.OUT)
btn = Pin(2, Pin.IN)
buzzer = PWM(Pin(5), freq=1000)
buzzer.duty(0)

high_count = 0
alarm = False
while True:
    x = adc.read()
    high_count = high_count + 1 if x > 2500 else 0
    if high_count >= 3:
        alarm = True
    if btn.value() == 1:
        alarm = False
        high_count = 0
    buzzer.duty(512 if alarm else 0)
    led.value(1 if alarm else 0)
    print(x, high_count, "ТРЕВОГА" if alarm else "")
    time.sleep(0.2)
