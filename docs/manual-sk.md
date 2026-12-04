# NeonPlan 3D – slovenský dodatok k príručke

[Úplná príručka v angličtine](manual.md) · [Úplná príručka v nemčine](anleitung.md)

## 7.6 Nábytkárska dielňa – tvorba schodísk

V dielni si vytvoríš vlastný nábytok. Prvým modulom je tvorba schodísk. Počas beta testovania je najskôr dostupný pre držiteľov Supporter Passu.

1. **Otvor dielňu.** V editore prejdi do **Nastavenia → Rozšírenia → Nábytkárska dielňa – tvorba schodísk**. Dielňu môžeš otvoriť aj z knižnice nábytku cez **Môj nábytok** a voľbu na vytvorenie schodiska.
2. **Vytvor schodisko.** Vyber šablónu a potvrď vytvorenie. K dispozícii sú priame schodiská, schodiská v tvare L, U alebo S, schodiská s podestou či kosými stupňami, úsporné a točité schodiská.
3. **Uprav rozmery a vyhotovenie.** Vľavo je 3D náhľad, ktorý môžeš otáčať a približovať. Poloha pohľadu sa pri úpravách zachová. Vpravo nastavíš stupne, šírku a hĺbku nášľapu, pri viacerých ramenách aj pre každé rameno zvlášť. Nastavíš tiež zatočenie, otvorené alebo uzavreté vyhotovenie, spodnú stranu, schodnice, zábradlie vľavo aj vpravo (drevené, tyčové, sklenené alebo s balustrádou), madlo na stene a farby. Pri točitom schodisku sa nastavuje priemer, uhol otočenia, smer a stĺp. Zábradlie je na vonkajšej strane. Zmeny sa ukladajú okamžite. Pri príliš strmom či úzkom schodisku alebo nedostatočnej priechodnej výške sa zobrazí dôvod a náhľad ponechá poslednú vyhovujúcu podobu.
4. **Vlož schodisko do pôdorysu.** Použi voľbu na vloženie v dielni alebo vyber kartu schodiska v sekcii **Môj nábytok**. Schodisko sa vloží do stredu vybratej miestnosti na otvorenom podlaží. Jeho výška sa prispôsobí výške podlažia a otvor v podlahe nad ním sa vytvorí automaticky.

**Opakované vloženie a zmeny.** Rovnaké schodisko môžeš vložiť viackrát. Úprava v dielni sa použije na všetky jeho výskyty v pláne a každý sa výškou prispôsobí svojmu podlažiu. Na vytvorenie variantu ulož schodisko ako kópiu. V pláne ho môžeš otvoriť v dielni, posúvať a otáčať ako iný nábytok. Staršie schodiská možno prevziať do nábytkárskej dielne. Odstránenie schodiska z dielne ponechá jeho vložené výskyty v pláne.

**Zobrazenie a rozmery.** Schodiská z dielne patria ku konkrétnemu plánu. Malé točité schodiská sú prirodzene strmé. Pri priemere približne pod 1,6 m sa často zobrazí upozornenie na krátky nášľap. Schodiská z dielne sa zobrazia aj na zariadeniach bez nainštalovaného modulu.

## Režim iba na prezeranie

Od verzie 4.0.3 sa dá na karte zapnúť voľba **Iba prezeranie** alebo nastaviť `view_only: true` v konfigurácii karty. Karta ďalej zobrazuje stav zariadení, no dotyk na nástennom tablete ich nezapne ani nevypne. Ovládacie prvky v paneli miestnosti sú uzamknuté. Predvolená hodnota je `false`.

## Symbol schodiska v balíku nábytku

Od verzie 4.0.6 možno pri čiare symbolu (`shape: "line"` so súradnicami `x1`, `z1`, `x2`, `z2`) nastaviť `"strong": true`. Čiara sa potom vykreslí výrazne ako šípka vstavaného schodiska. Ak symbol chýba, pôdorys vykreslí jednotlivé diely zhora. Podrobnosti sú v [dokumentácii balíkov](packs.md).
