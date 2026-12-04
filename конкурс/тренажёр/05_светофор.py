# Задача 05. Светофор: зелёный 3 с → зелёный мигает 3 раза → жёлтый 1 с → красный 3 с → снова.
# ---------------- решение ----------------
import time
from machine import Pin

red = Pin(0, Pin.OUT)
yellow = Pin(1, Pin.OUT)
green = Pin(2, Pin.OUT)

def only(led):
    for l in (red, yellow, green):
        l.off()
    if led:
        led.on()

while True:
    only(green)
    time.sleep(3)
    for _ in range(3):
        green.off()
        time.sleep(0.3)
        green.on()
        time.sleep(0.3)
    only(yellow)
    time.sleep(1)
    only(red)
    time.sleep(3)
