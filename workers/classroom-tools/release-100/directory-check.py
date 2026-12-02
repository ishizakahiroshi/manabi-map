from pathlib import Path
import json, csv, sys
from playwright.sync_api import sync_playwright
from html.parser import HTMLParser
directory=Path(__file__).parent
ids={"cube-net":42,"function-graph":46,"equation-balance":47,"signed-number-line":48,"fraction-strips":49,"proportion-graph":50,"histogram-lab":53,"counting-tree":54,"pythagoras-squares":56,"vector-operations":58,"unit-circle-trig":59,"secant-tangent":60,"lever-balance":61,"pendulum-period":62,"resistor-circuit":63,"magnet-poles":64,"light-refraction":65,"thin-lens":66,"sound-waveform":67,"traveling-wave":68,"straight-line-motion":69,"free-fall":70,"spring-force":71,"friction-force":72,"contact-pressure":73,"buoyancy-lab":74,"water-pressure":75,"pulley-work":76,"gear-ratio":77,"heat-change":78,"mechanical-energy":79,"electrical-energy":80,"binary-lab":141,"hex-lab":142,"pixel-art-lab":143,"compression-lab":144,"network-lab":145,"web-basics":146,"spreadsheet-lab":147,"database-lab":148,"sorting-lab":149,"search-algorithm":150,"logic-gates":151,"flowchart-lab":152,"debug-learning":153,"accessibility-lab":160,"education-cost":161,"living-cost":162,"school-visit-checklist":163,"application-calendar":164,"career-interest-map":165,"budget-planner":175,"price-comparison":176,"recipe-scale":177,"reading-ruler":194,"composition-outline":29,"question-box":38,"portfolio-notebook":40,"interest-lab":173,"scale-of-world":192,"map-projection":191,"opinion-map":30,"learning-path":193,"visual-schedule":195,"seat-plan":1,"group-maker":2,"random-order":3,"lesson-timer":4,"timetable":5,"duty-rotation":6,"checklist-print":7,"learning-paper":8,"answer-sheet":9,"flashcard-maker":10,"chart-maker":11,"timeline-maker":12,"rubric-maker":13,"certificate-maker":14,"classroom-board":15,"tally-counter":16,"research-notebook":17,"speech-rehearsal":18,"label-sheet":19,"reading-log":20,"study-plan":21,"mistake-notebook":23,"home-learning-log":24,"homework-board":25,"reading-response":28,"source-notes":34,"presentation-outline":36,"research-data-table":39,"triangle-lab":41,"compass-construction":43,"symmetry-lab":44,"coordinate-lab":45,"probability-trials":51,"distribution-lab":52,"prime-sieve":55,"sector-lab":57}
class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links={}
        self.slug=None
    def handle_starttag(self,tag,attrs):
        if tag=='a':
            self.slug=dict(attrs)['href'].split('/')[0]
    def handle_data(self,data):
        if self.slug:
            self.links[self.slug]=data.strip()
    def handle_endtag(self,tag):
        if tag=='a':self.slug=None
parser=Links()
assets=Path('examples/classroom-tools')
parser.feed((assets/'index.html').read_text(encoding='utf-8'))
assert len(set(ids.values()))==100 and set(ids)==set(parser.links)=={p.name for p in assets.iterdir() if p.is_dir()}
with (directory/'inventory.csv').open('w',encoding='utf-8-sig',newline='') as f:
    writer=csv.writer(f)
    writer.writerow(['候補番号','道具名','公開URL'])
    for slug in sorted(ids,key=ids.get):
        writer.writerow([f'{ids[slug]:03}',parser.links[slug],'https://tools.manabi-map.app/'+slug+'/'])
base,stage=sys.argv[1:]
out=directory/stage
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome')
    for w in [320,390]:
        p=b.new_page(viewport={'width':w,'height':650})
        p.goto(base,wait_until='networkidle')
        assert p.locator('nav li:visible').count()==100
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        p.screenshot(path=out/f'directory-{w}.png')
        q=p.locator('#query')
        q.fill('時間割')
        assert 0<p.locator('nav li:visible').count()<100 and p.get_by_role('link',name='週間時間割').is_visible()
        q.fill('該当するものがない語qz')
        assert p.locator('nav li:visible').count()==0
        q.fill('')
        assert p.locator('nav li:visible').count()==100
        p.close()
    b.close()
print('100 unique IDs, routes and labels; search and 320/390px PASS')

