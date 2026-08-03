import time
import json
import sys
import urllib.request
import urllib.error

# Configuration
API_URL = "http://localhost:3000/api/v1"
ADMIN_SECRET = "change-me-in-production"  # Matches .env.example
OUTPUT_FILE = "output.wav"

def make_request(method, url, headers=None, data=None):
    if headers is None:
        headers = {}
    
    req_data = None
    if data is not None:
        req_data = json.dumps(data).encode('utf-8')
        headers['Content-Type'] = 'application/json'
        
    req = urllib.request.Request(url, data=req_data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as response:
            return response.read(), response.status
    except urllib.error.HTTPError as e:
        print(f"HTTP Error: {e.code} - {e.read().decode('utf-8')}")
        raise e
    except urllib.error.URLError as e:
        print(f"URL Error: {e.reason}")
        raise e

def main():
    print("🎙️  Testing IndicF5 TTS Backend 🎙️")
    print("-" * 40)

    # 1. Create a User to get an API Key
    print("1. Provisioning a new user via Admin API...")
    try:
        response_body, _ = make_request(
            "POST", 
            f"{API_URL}/admin/users", 
            headers={"x-admin-key": ADMIN_SECRET},
            data={"name": "Test User", "requestsPerHour": 100}
        )
        user_data = json.loads(response_body)["data"]
        api_key = user_data["apiKey"]
        print(f"✅ User created successfully! API Key: {api_key[:8]}...\n")
    except Exception as e:
        print(f"❌ Failed to create user: {e}")
        sys.exit(1)

    # 2. Submit a TTS Job
    print("2. Submitting a TTS job...")
    text_to_speak = "আমি বাংলায় কথা বলি। (I speak in Bengali.) This is a test of the IndicF5 TTS engine."
    try:
        response_body, _ = make_request(
            "POST",
            f"{API_URL}/tts/jobs",
            headers={"x-api-key": api_key},
            data={"text": text_to_speak}
        )
        parsed = json.loads(response_body)
        job_data = parsed.get("data", parsed)
        job_id = job_data["jobId"]
        print(f"✅ Job submitted successfully! Job ID: {job_id}\n")
    except Exception as e:
        print(f"❌ Failed to submit job: {e}")
        sys.exit(1)

    # 3. Poll for Job Completion
    print("3. Polling for job completion (this may take a bit)...")
    status = "pending"
    poll_count = 0
    while status in ["pending", "processing"]:
        time.sleep(2)  # Wait 2 seconds between polls
        poll_count += 1
        
        try:
            response_body, _ = make_request(
                "GET",
                f"{API_URL}/tts/jobs/{job_id}",
                headers={"x-api-key": api_key}
            )
            parsed_poll = json.loads(response_body)
            job_status_data = parsed_poll.get("data", parsed_poll)
            status = job_status_data["status"]
            
            print(f"   [{poll_count}] Status: {status}")
            
            if status == "completed":
                print(f"✅ Job finished in {job_status_data.get('processingTimeMs', 0)} ms!\n")
                break
            elif status == "failed":
                print(f"❌ Job failed: {job_status_data.get('errorMessage')}")
                sys.exit(1)
        except Exception as e:
            print(f"❌ Failed to poll job: {e}")
            sys.exit(1)

    # 4. Download the Audio
    print(f"4. Downloading the generated audio to '{OUTPUT_FILE}'...")
    try:
        req = urllib.request.Request(f"{API_URL}/tts/jobs/{job_id}/audio", headers={"x-api-key": api_key})
        with urllib.request.urlopen(req) as response, open(OUTPUT_FILE, "wb") as f:
            while True:
                chunk = response.read(8192)
                if not chunk:
                    break
                f.write(chunk)
                
        print(f"✅ Download complete! You can now play '{OUTPUT_FILE}'.")
    except Exception as e:
        print(f"❌ Failed to download audio: {e}")
        sys.exit(1)

if __name__ == "__main__":
    main()
