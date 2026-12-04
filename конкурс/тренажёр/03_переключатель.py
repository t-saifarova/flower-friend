# Задача 03. Нажал кнопку — светодиод включился и горит. Нажал ещё раз — выключился.
# Подсказка: реагировать на МОМЕНТ нажатия (было 0, стало 1), а не на «нажата».
# ---------------- решение ----------------
import time
from machine import Pin

led = Pin(0, Pin.OUT)
btn = Pin(2, Pin.IN)

on = False
prev = 0
while True:
    cur = btn.value()
    if cur == 1 and prev == 0:      # фронт: только что нажали
        on = not on
        led.value(1 if on else 0)
        time.sleep(0.2)             # защита от дребезга
    prev = cur
    time.sleep(0.01)
