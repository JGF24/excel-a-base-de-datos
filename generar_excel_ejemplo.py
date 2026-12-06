"""Genera el Excel de ejemplo, apuntado «como se apunta a mano» en una tienda pequeña.

Uso:  python generar_excel_ejemplo.py   ->  ejemplo/ventas-la-molienda.xlsx

La hoja «Ventas» lleva a propósito los fallos típicos de una hoja real:
nombres de cliente escritos de varias formas, importes como texto, fechas como texto,
filas repetidas, una fila sin cantidad, un producto que no existe y un total mal sumado.
"""
import random
from datetime import datetime, timedelta
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

random.seed(11)
SALIDA = Path(__file__).parent / "ejemplo" / "ventas-la-molienda.xlsx"

PRODUCTOS = [  # sku, nombre, categoría, precio, stock, mínimo
    ("CAF-01", "Café Etiopía Yirgacheffe 250 g", "Café", 11.50, 3, 6),
    ("CAF-02", "Café Colombia Huila 250 g", "Café", 9.90, 24, 6),
    ("CAF-03", "Café Brasil Cerrado 1 kg", "Café", 28.00, 9, 4),
    ("CAF-04", "Café descafeinado 250 g", "Café", 10.50, 14, 5),
    ("CAF-05", "Cápsulas compatibles (20 uds.)", "Café", 6.90, 2, 10),
    ("TE-01", "Té verde sencha 100 g", "Té", 7.20, 18, 5),
    ("TE-02", "Rooibos vainilla 100 g", "Té", 6.50, 11, 5),
    ("TE-03", "Chai especiado 100 g", "Té", 7.80, 4, 4),
    ("ACC-01", "Prensa francesa 1 l", "Accesorios", 24.90, 7, 3),
    ("ACC-02", "Molinillo manual de acero", "Accesorios", 39.00, 5, 2),
    ("ACC-03", "Taza de cerámica artesanal", "Accesorios", 14.50, 22, 6),
    ("ACC-04", "Filtros de papel V60 (100 uds.)", "Accesorios", 5.90, 30, 10),
]
PESOS = [9, 12, 4, 5, 10, 6, 5, 5, 2, 2, 4, 6]
CLIENTES = ["Ana López", "Marcos Pérez", "Lucía Rey", "Brais Otero", "Sara Gómez", "Iago Vázquez", "Noa Castro",
            "Pablo Seoane", "Carmen Díaz", "Xoán Varela", "Elena Moure", "David Pena", "Laura Fraga", "Hugo Lema"]


def otra_forma(nombre: str) -> str:
    """El mismo cliente, escrito como lo escribiría alguien con prisa."""
    sin_tildes = nombre.translate(str.maketrans("áéíóúÁÉÍÓÚ", "aeiouAEIOU"))
    return random.choice([nombre.lower(), sin_tildes, nombre.upper(), f" {nombre} ", sin_tildes.lower(), nombre.replace(" ", "  ")])


def main() -> None:
    wb = Workbook()
    cab = Font(bold=True, color="FFFFFF")
    fondo = PatternFill("solid", fgColor="1F4E79")

    prod = wb.active
    prod.title = "Productos"
    prod.append(["SKU", "Producto", "Categoría", "Precio", "Stock", "Mínimo"])
    for fila in PRODUCTOS:
        prod.append(list(fila))

    ven = wb.create_sheet("Ventas")
    ven.append(["Fecha", "Cliente", "Producto", "Cantidad", "Total", "Estado"])

    filas = []
    dia = datetime(2026, 8, 3, 10, 0)
    while dia < datetime(2026, 12, 3, 12, 0):
        crecimiento = 1 if dia.month < 10 else 2  # el negocio vende más en otoño
        for _ in range(random.choice([1, 1, 2, 2, 3]) + crecimiento - 1):
            _sku, nombre, _cat, precio, _s, _m = random.choices(PRODUCTOS, weights=PESOS)[0]
            cantidad = random.choice([1, 1, 1, 2, 2, 3])
            hora = dia + timedelta(hours=random.randint(0, 9), minutes=random.choice([0, 5, 10, 15, 20, 30, 40, 45, 50]))
            estado = "Pendiente" if hora > datetime(2026, 12, 1, 18) else "Enviado"
            filas.append([hora, random.choice(CLIENTES), nombre, cantidad, round(cantidad * precio, 2), estado])
        dia += timedelta(days=random.choice([1, 1, 2]))

    # ---- Los fallos típicos de una hoja llevada a mano ----
    for f in random.sample(filas, 28):          # el mismo cliente, escrito distinto
        f[1] = otra_forma(f[1])
    for f in random.sample(filas, 12):          # importes escritos como texto
        f[4] = f"{f[4]:.2f} €".replace(".", ",")
    for f in random.sample(filas, 10):          # fechas escritas como texto
        f[0] = f[0].strftime("%d/%m/%Y %H:%M")
    for f in random.sample(filas, 6):           # el producto en minúsculas o con espacios
        f[2] = random.choice([f[2].lower(), f"{f[2]}  ", f[2].upper()])
    for f in random.sample(filas, 5):           # estados sin mayúscula
        f[5] = f[5].lower()

    repetidas = [list(f) for f in random.sample(filas, 3)]             # filas copiadas dos veces
    for r in repetidas:
        filas.insert(filas.index(next(f for f in filas if f[0] == r[0] and f[2] == r[2])) + 1, r)
    filas.insert(40, [datetime(2026, 9, 14, 11, 30), "Sara Gómez", "Café Colombia Huila 250 g", None, 9.90, "Enviado"])      # sin cantidad
    filas.insert(95, [datetime(2026, 10, 20, 17, 0), "David Pena", "Cafetera italiana 6 tazas", 1, 22.00, "Enviado"])        # producto que no existe
    filas.insert(130, ["31/11/2026 10:00", "Noa Castro", "Té verde sencha 100 g", 1, 7.20, "Enviado"])                        # fecha imposible
    filas.insert(150, [datetime(2026, 11, 12, 12, 15), "Hugo Lema", "Molinillo manual de acero", 2, 68.00, "Enviado"])        # total mal sumado (son 78,00)

    for f in filas:
        ven.append(f)
    for n in range(2, ven.max_row + 1):
        if isinstance(ven.cell(row=n, column=1).value, datetime):
            ven.cell(row=n, column=1).number_format = "dd/mm/yyyy hh:mm"

    for hoja, anchos in ((prod, [10, 34, 13, 10, 8, 9]), (ven, [18, 20, 34, 10, 12, 12])):
        for col, ancho in enumerate(anchos, start=1):
            c = hoja.cell(row=1, column=col)
            c.font, c.fill = cab, fondo
            hoja.column_dimensions[c.column_letter].width = ancho
        hoja.freeze_panes = "A2"

    wb.active = 1
    SALIDA.parent.mkdir(exist_ok=True)
    wb.save(SALIDA)
    print(f"{SALIDA}  ({len(filas)} filas de ventas)")


if __name__ == "__main__":
    main()
