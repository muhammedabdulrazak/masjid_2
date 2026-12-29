"""Compare every generated calendar date to the independent FastAPI calculation path."""
import json,os,sys,secrets
from datetime import date
from pathlib import Path
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'backend'))
os.environ.update(DATABASE_URL='sqlite+pysqlite:///:memory:',SECRET_KEY=secrets.token_hex(32))
from app.prayer import calculate
from app.schemas import Config
cfg=Config(name='Fixture',city='Test',latitude=11.0315,longitude=75.951).data()
rows=(root/'android-tv/core/build/prayer-reference.jsonl').read_text().splitlines()
assert len(rows)==3653
for line in rows:
    row=json.loads(line)
    expected=calculate(date.fromisoformat(row['date']),cfg)
    assert expected==row['times'],(row,expected)
print('PASS: all 3,653 dates and 29,224 timing fields match the Python reference.')
