import urllib.request
import json

url = "http://localhost:8000/predict"
data = {"text": "Bitcoin is secretly controlled by the government"}

req = urllib.request.Request(
    url,
    data=json.dumps(data).encode(),
    headers={"Content-Type": "application/json"}
)

response = urllib.request.urlopen(req)
result = json.loads(response.read().decode())
print(json.dumps(result, indent=2))