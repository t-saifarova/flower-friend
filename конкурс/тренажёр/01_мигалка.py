# Задача 01. Светодиод мигает: 0,5 с горит, 0,5 с не горит — бесконечно.
# ---------------- решение ----------------
import time
from machine import Pin

led = Pin(0, Pin.OUT)   # номер вывода — по документации набора

while True:
    led.on()
    time.sleep(0.5)
    led.off()
    time.sleep(0.5)
