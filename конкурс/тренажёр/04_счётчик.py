# Задача 04. Считаем нажатия кнопки (печатаем счёт). После 5-го нажатия
# светодиод мигает 3 раза, и счёт начинается заново.
# ---------------- решение ----------------
import time
from machine import Pin

led = Pin(0, Pin.OUT)
btn = Pin(2, Pin.IN)

def blink(times, pause=0.2):
    for _ in range(times):
        led.on()
        time.sleep(pause)
        led.off()
        time.sleep(pause)

count = 0
prev = 0
while True:
    cur = btn.value()
    if cur == 1 and prev == 0:
        count += 1
        print("нажатий:", count)
        time.sleep(0.2)
        if count == 5:
            blink(3)
            count = 0
    prev = cur
    time.sleep(0.01)
