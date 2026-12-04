# Задача 02. Пока кнопка нажата — светодиод горит, отпустили — гаснет.
# ---------------- решение ----------------
import time
from machine import Pin

led = Pin(0, Pin.OUT)
btn = Pin(2, Pin.IN)    # если кнопка «наоборот» — добавьте Pin.PULL_UP и сравнивайте с 0

while True:
    if btn.value() == 1:
        led.on()
    else:
        led.off()
    time.sleep(0.02)
