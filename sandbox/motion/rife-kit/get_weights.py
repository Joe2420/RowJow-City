"""Fetches the RIFE v4.26 weights (flownet.pkl, 24.6 MB) from huggingface.co/hzwer/RIFE into train_log/, checked by hash."""
import hashlib, io, os, urllib.request, zipfile
URL = "https://huggingface.co/hzwer/RIFE/resolve/main/RIFEv4.26_0921.zip"
SHA = "45c7f74156704769dc9f85cfcaf8552e1e926f9399dcfa3a553dee88fac6f53f"
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "train_log", "flownet.pkl")
if os.path.exists(out) and hashlib.sha256(open(out, "rb").read()).hexdigest() == SHA: print("already there"); raise SystemExit
data = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(URL, timeout=300).read())).read("RIFEv4.26_0921/flownet.pkl")
if hashlib.sha256(data).hexdigest() != SHA: raise SystemExit("flownet.pkl does not match the expected hash")
open(out, "wb").write(data); print("saved", out)
