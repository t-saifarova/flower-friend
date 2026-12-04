# Задача 12. Сыграть на зуммере «до-ре-ми-фа-соль» (по 0,3 с), затем пауза 1 с — по кругу.
# Частоты: до 262, ре 294, ми 330, фа 349, соль 392 Гц.
# ---------------- решение ----------------
import time
from machine import Pin, PWM

buzzer = PWM(Pin(5), freq=440)
buzzer.duty(0)

notes = [262, 294, 330, 349, 392]
while True:
    for f in notes:
        buzzer.freq(f)
        buzzer.duty(512)
        time.sleep(0.3)
        buzzer.duty(0)
        time.sleep(0.05)
    time.sleep(1)
