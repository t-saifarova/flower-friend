# Задача 06. Светодиод плавно разгорается за ~1 с и плавно гаснет — по кругу.
# ---------------- решение ----------------
import time
from machine import Pin, PWM

pwm = PWM(Pin(0), freq=1000)

while True:
    for d in range(0, 1024, 16):      # 0 → 1023
        pwm.duty(d)                   # на некоторых платах: pwm.duty_u16(d * 64)
        time.sleep(0.015)
    for d in range(1023, -1, -16):    # 1023 → 0
        pwm.duty(d)
        time.sleep(0.015)
