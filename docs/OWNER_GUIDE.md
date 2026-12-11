# Owner guide (Hinglish)

Admin panel: aapka private link (Cloudflare). Isse sirf aap kholo. Login = apna **owner** username + password.

## Roz / mahine ke kaam

| Kaam | Kaise |
|---|---|
| Naye teachers banana | Panel -> **Add Teachers** -> ek line me ek username -> **Plan** (Monthly / Half-Yearly / Yearly / Pending / Custom days) -> **Create Accounts**. Jo passwords dikhen unhe **turant** CSV me download ya copy karo (dobara nahi dikhenge). Har teacher ko uska username + password alag se bhejo. |
| Payment aayi (monthly / half-yearly / yearly) | **Teachers** -> uske saamne **Renew** -> plan chuno: **Monthly = 30 din**, **Half-Yearly = 183 din**, **Yearly = 365 din**. Click karne se pehle naya expiry date dikhta hai. Account Active ho jata hai; abhi ke baki din bhi nahi jate (naye din purani expiry ke baad jodte hain, expire ho chuka ho to aaj se). |
| Naya teacher subscription maange | Login screen ke neeche **New To Unacademy YT Poll? Request A Subscription** hai. Isme plan chun kar wo tumhe **Email** (abhinay.sds@gmail.com, plan pehle se likha hua) ya **Instagram** (QR scan / Open Instagram) par contact karta hai. Tum payment lekar **Add Teachers** se uska account banao aur username-password bhej do. (Email/Instagram ka address badalna ho to `src/core/contact.ts` aur `src/renderer/src/Lock.tsx` + QR image `insta-qr.jpg` badalni padegi.) |
| Lifetime access dena | **Renew** -> **♾ Lifetime**. Account kabhi expire nahi hoga jab tak tum **Suspend** na karo. Naye teacher ke liye **Add Teachers** me plan **Lifetime** chuno. (Baad me Monthly/Yearly dene par wo wapas time-limited ho jata hai.) |
| Payment nahi aayi / access rokna | **Suspend**. 2 minute ke andar uski app lock ho jati hai. Wapas dena ho to **Activate** ya **Renew**. |
| Teacher password bhool gaya | **Reset Password** -> **Apply** -> naya password teacher ko bhejo. Teacher baad me app me **Change Password** se apna rakh sakta hai. |
| Kisi ko hamesha ke liye hatana | **Delete** (username type karna padta hai). Sirf rokna ho to Suspend karo. |
| Kya hua dekhna | **Audit Log** tab: kisne, kab, kisko, kya kiya. |

Badge **in use now** = account abhi kisi device par khula hai.

Status matlab: **Active** = chal raha hai - **Pending** = account bana par abhi activate nahi - **Suspended** = aapne roka -
**Expired** = expiry date nikal gayi.

Teacher ko ye batao: app har baar password maangegi. Password ke aage-peeche ka space ignore hota hai. Internet chala
jaye to app 24 ghante tak chalti rehti hai.

## Ek account = ek device
Ek teacher ka account ek hi jagah (ek computer/board) par chalta hai. Doosri jagah login karne par error aata hai:
"This Account Is Already Open On Another Device...". Pehli jagah app band hote hi (ya crash/bijli jaane par **5 minute baad**) account free ho jata hai.
Agar teacher ka purana computer kharab ho gaya aur wo 5 minute ruk nahi sakta: panel me us teacher ke saamne **"in use now"** dikhega
aur **Force Sign-out** button milega - usse account turant free ho jata hai.
Owner account par ye rule nahi lagta. Supabase me `003_single_session.sql` ek baar chalani padti hai.

## Password rules
Teachers ke password kam se kam **6 characters** ke ho sakte hain (6-digit PIN jaise `482915` ya letters+numbers).
**Add Teachers** me "Starting password for everyone" bhar sakte ho (sabko wahi), ya khaali chhodo to har teacher ko alag random password milta hai.
**Reset Password** me bhi apna password type kar sakte ho. Supabase me **Authentication -> Sign In / Providers -> Email -> Minimum password length = 6** hona chahiye.
Dhyan: chhota/sabka same password kam surakshit hai (koi doosre ka username jaan kar andaza laga sakta hai). Owner account ka password hamesha lamba rakho.

## Apna owner account safe rakhna
1. Mazboot, unique password; password manager me rakho.
2. **Spare owner account** banao (zaroori): Supabase -> Authentication -> Users -> Add user -> `backup_owner@pollverse.example`
   + password + *Auto Confirm User*. Phir SQL Editor me:
   `update public.profiles set role='owner', status='active', expires_at=null where username='backup_owner';`
   Credentials alag, safe jagah rakho. Agar main owner ka password kho jaye to spare se panel me jaake kaam chal jayega.
3. Owner ka password panel se reset nahi hota (owner accounts protected hain). Zaroorat pade to spare owner se login karo, Supabase me purana owner user delete karke dobara banao aur upar wali SQL (role='owner') chalao.
4. Supabase **database password**, **service/secret key**, ya kisi teacher ka password kisi ko (mujhe bhi) mat bhejo.

## Backup (Free plan me automatic backup nahi hai)
Mahine me ek baar (ya bade badlav ke baad):
1. Supabase -> **Table Editor** -> `profiles` -> upar **Export** -> *Export to CSV*. File safe jagah rakho.
2. SQL Editor me `select * from public.audit_log order by id;` chalao -> neeche **Export** -> CSV.
3. (Optional) Panel ke **Add Teachers** ka CSV (jisme passwords the) alag, safe rakho ya delete kar do.

Recovery: agar sab kuch ud jaye - naya Supabase project banao, `001_init.sql` aur `002_admin.sql` chalao, function deploy
karo, owner banao, phir panel se teachers dobara banao (naye passwords). CSV se purani expiry dates dekh kar set kar do.

## Supabase Free plan ki baatein
- Project **1 hafta bilkul inactive** rahe to pause ho jata hai. Teachers roz login karte hain to nahi hoga. Agar
  chutti ke baad app me "Something went wrong" aaye, to Supabase dashboard kholo: pause dikhe to **Restore / Unpause** dabao.
- 500 MB database, 50,000 monthly users, 500,000 function calls: 40-50 teachers ke liye bahut kam use hota hai.
- Free plan pe automatic backup nahi, isliye upar wala backup zaroor lo.

## Live hone se pehle checklist
- [ ] `test01`, `test02` jaise test accounts **Delete** kiye.
- [ ] Spare owner account bana liya.
- [ ] Windows PC par (smart board) `.exe` test kiya: login, poll, bubble, CSV.
- [ ] Teachers ko username/password alag-alag bheje (ek hi group me sabka nahi).
- [ ] Pehla backup liya.
- [ ] Admin panel ka link sirf aapke paas hai.

## Agar kuch toot jaye
| Dikkat | Dekho |
|---|---|
| Teacher: "Incorrect Username Or Password" | Username chhote letters me? Password sahi? Na mile to **Reset Password**. |
| Teacher: "Awaiting Activation / Suspended / Expired" | Panel me status dekho -> **Renew** ya **Activate**. |
| Panel: "Could not load teachers" | Apna session khatam ho gaya (dubara sign in), ya Supabase paused. |
| Add Teachers / Reset fail | Supabase -> Edge Functions -> `smart-service` -> Logs dekho; "Verify JWT" OFF hona chahiye. |
| Teacher ki app lock ho gayi class ke beech | Status check karo; expiry nikal gayi ho to Renew (app me dobara login). |


## Auto-update (naya version apne aap)

**Ek baar ka setup (tumhe karna hai):**
1. GitHub par naya **Public** repo banao: naam `PollVerse-Releases` (README add kar sakte ho). Isme sirf .exe jayega, code nahi.
2. GitHub -> Settings -> Developer settings -> Personal access tokens -> **Fine-grained tokens** -> Generate new token. Repository access: **Only select repositories** -> sirf `PollVerse-Releases`. Permissions -> Repository permissions -> **Contents: Read and write**. Expiry: 1 saal. Token copy karo (ye kisi ko mat bhejna, mujhe bhi nahi).
3. Apne **private code repo** me: Settings -> Secrets and variables -> Actions -> **New repository secret**. Name: `RELEASES_TOKEN`, Secret: wo token. Save.

**Har naye version ke liye:**
1. Code upload karo (`package.json` me `version` badhana zaroori hai, jaise 1.18.0 -> 1.19.0).
2. Actions -> Build Windows app -> Run workflow -> **publish** ka tick lagao -> Run.
3. Green hone par `PollVerse-Releases` me naya release dikhega. Smart board par app 30 minute ke andar (ya agli baar khulne par) naya version download kar leta hai aur **Restart & Update** bar dikhata hai. Poll chal raha ho to button "After The Poll" dikhata hai.
4. Bina publish ke sirf test .exe chahiye to publish tick mat lagao (purana tareeka).

**Dhyan:** Pehla version smart board par ek baar manually install karna padta hai. Version number purane se bada hi hona chahiye, warna app update nahi dekhega. Token expire ho jaye to naya token banakar secret badal dena.

## Update ka button (v1.18.1+)
**Login screen** ke neeche **Version x.y.z · Check For Updates** line dikhti hai (app ke andar nahi). Button dabane par app GitHub se check karta hai:
- "You Are Up To Date ✓" = latest hai.
- Naya mila to download hota hai, phir upar hari bar me **Restart & Update** aata hai.
- Bina internet ke "Could Not Check" dikhta hai.
Ye sab sirf installed app me chalta hai (npm run dev me nahi).

## v1.19.0: Timer ring aur Add Time
- Poll chalte waqt A/B/C/D ke percentage **nahi dikhte** (bacche copy na karein). Data app tak aata hi nahi.
- Beech me bada gol timer: seconds ghat'te hain, ring hara → peela → laal hoti hai, aakhri 5 sec pulse karta hai.
- Neeche **+15s +30s +45s +60s +90s** chips aur bada **+15s** button: har tap +15s jodta hai (2 tap = +30s). Ek poll maximum 30 minute tak badh sakta hai.
- Timer 0 hote hi 2 second ka "TIME'S UP!" screen aata hai (tap karke skip), phir percentage wali screen. Timer chips ab 15/30/45/60/90.
- Bubble: poora gola OS-native drag hai (smooth). Khula karne ke liye beech ke logo pe tap karo (Windows par gole pe kahin bhi chhota tap bhi chalta hai).

## v1.19.2: kam jagah (compact window)
- Login ke baad app ab **280×440** me khulta hai (pehle 320×600). Poll start, countdown, band hone ke baad ke options, sab isme fit hain.
- "Timer" chips sirf poll start karne se pehle dikhte hain, baad me jagah bachane ke liye chhup jate hain.
- Sahi jawab chunne ke baad leaderboard (10 naam) ke liye window **apne aap thodi badi (320×600)** hoti hai, aur **New Poll** dabate hi wapas chhoti (280×440).
- Tum khud grip se size badlo ya ghatao to wahi size yaad rehta hai, aur auto-size us poll ke liye ruk jata hai.
- v1.19.3: window ab **280×440** me khulta hai aur poll ke kisi bhi screen (start, countdown, band hone ke baad, sahi option chunna) me **scroll nahi** hota. Sirf leaderboard (25 naam) scroll karta hai.
- Sabse chhota size jo app allow karta hai 280×380 hai, lekin us par band hone ke baad wali screen scroll karne lagti hai.
- v1.19.4 (badla v1.19.6 me): A/B/C/D ke 0% wale bars Start Poll se pehle ab bhi dikhte hain. Chat-link wala box poll shuru hone ke baad kholne par content ke upar tairta hai.
- v1.19.5: "Check For Updates" ab sirf login screen par hai. App ke andar sirf tab hari bar aati hai jab naya version download ho chuka ho (**Restart & Update**). Background me app har 30 minute me khud check karta rehta hai.
- v1.19.6: poll-type cards ka text ab kat'ta nahi; chat-link box aur cards compact kiye. Window default **280×450**. Sabse bhaari screen (link box khula + poll type) 420px leti hai, to scroll nahi aata.
- v1.19.7: poll-type cards ke andar ka icon + text ab box ke beech (vertical centre) me aata hai.
- v1.19.8: A/B/C/D wali rows ab window ki khaali jagah apne aap baant leti hain (chipki nahi, neeche bematlab khaali jagah nahi). Window chhoti ho to rows patli ho jati hain, bari ho to chaudi.

## v1.19.11: Hall of Fame (15 / 30 din ki ranking)

**Kya hai:** Login ke baad sabse pehle **🏆 HALL OF FAME** khulta hai: Champion, Most Regular, Speed King, Longest Streak, Rising Star + Top Learners. Upar **Last 15 Days / Last 30 Days** tab aur ⟳ refresh. **▶ Start Today's Class** dabao to poll wali screen. Class ke beech kabhi bhi header ka **🏆** button (poll chalte waqt chhupa rehta hai).

**Data kahan rehta hai:** Har class (ek live link, ek din) ka hisaab pehle isi computer par save hota hai, phir tumhare account (Supabase) par upload. Kisi bhi studio / computer par login karo, sab classes jud kar dikhti hain. Internet nahi = data computer par ruka rehta hai, internet aate hi khud upload. Ranking rolling 15 / 30 din ki; kachcha data 60 din baad khud delete.

**Niyam:** Class tabhi gini jaati hai jab usme kam se kam 1 poll hua ho. Bachcha "aaya" = koi poll ka jawab diya YA chat me kuch likha. Speed King ke liye kam se kam 10 sahi jawab; Most Regular / Streak ke liye kam se kam 2 classes; Rising Star ke liye kam se kam 4 classes. Jab tak shart poori nahi, card par "?" dikhta hai.

**Ek baar ka setup (zaroori, warna sirf isi computer ka data dikhega):**
1. Supabase > SQL Editor > `supabase/005_hall_of_fame.sql` paste karke **Run**. (004 ki zaroorat nahi.)
2. Cloudflare par naya `admin/index.html` upload karo: naya (PollVerse) look + **Set Name** aur **My Name In App** buttons. Brands wala tab tab tak chhupa rehta hai jab tak `004_brands.sql` + naya edge function nahi lagate; lagate hi apne aap dikhne lagta hai.
3. Admin panel > Teachers > **Set Name** > jaise "Abhinay Sir" > Save. Apne (owner) account ke liye upar **My Name In App**. App me agle login se "Abhinay Sir's Classes" dikhega.

- Leaderboard: **▾ Show 25 More** dabane par seedha rank 26–50 dikhte hain (1–25 dobara nahi); **▴ Back To 1–25** se wapas.
- Privacy: Live link connect hone par ("Live Chat Connected" dikhne ke **2 second baad**) upar ka link wala panel apne aap band ho jata hai, taaki bachchon ko tumhara login naam na dikhe. Error aaye to band nahi hota. Dobara kholna ho to hare dot wala ▾ button.

## v1.19.11: Admin panel (Overview · Usage · My Account)
- **Overview** (pehla page): Paying teachers, Used this week, Polls this week / month, Students reached, Ending ≤ 7 days, **Paying but idle**. 30 din ka "polls per day" chart (bar par mouse le jao = us din kis teacher ne kitne poll kiye). **Needs attention** list (renewal paas, paise de rahe par use nahi kar rahe, expired, pending) seedhe **Renew** button ke saath.
- **Usage**: har teacher ka card: last poll kab, is hafte / is mahine kitni class + poll, kitne bachche, 30 din ki chhoti chart. Filter: Active this week / Slowing down / Idle 30+ days / No data yet. **Download CSV**.
- **My Account**: tumhara Login ID (Copy button), app me naam, last sign-in, aur **Change Password** (sign-in rehte hue; owner ke liye 10+ akshar).
- Usage ke liye ek baar: Supabase > SQL Editor > `supabase/006_admin_usage.sql` > Run. Data v1.19.11 se aage ka hi hota hai.

### Owner password bhool gaye (aur sign-in bhi nahi ho raha)
Password kahin dikhta nahi (Supabase bhi nahi dekh sakta). Naya set karo:
1. Supabase > SQL Editor me (apna username aur naya password daal kar) Run:
   `update auth.users set encrypted_password = extensions.crypt('NAYA_PASSWORD', extensions.gen_salt('bf')) where email = 'abhi_owner@pollverse.example';`
2. Login ID = username hi hai (yahan `abhi_owner`). Username yaad nahi? SQL Editor me: `select username, role from public.profiles where role = 'owner';`
3. Naya password turant password manager me save karo.

## v1.19.12: Security pack + har teacher ki apni branding (default = Unacademy)

### Security pack
- Main process (chat padhna, jawab pehchanna, scoring, Hall of Fame) ab **bytecode** me jaata hai: `.exe` khol kar bhi padhne layak JavaScript nahi milta. Baaki code minify, source maps band.
- Electron **fuses**: exe ko Node ki tarah chalana, NODE_OPTIONS, --inspect debugger, aur bahar ke "app" folder se load karna band.
- Build check: in me se kuch bhi chhoot jaye to build wahin ruk jata hai.
- `LICENSE` (All rights reserved), package `private`.
- Build me dikkat aaye to `.github/workflows/build-windows.yml` me dono jagah `PV_BYTECODE: '1'` ko `'0'` kar do (sirf bytecode band hota hai, baaki suraksha rehti hai).
- **Kill switch** (004 SQL ke baad): purane version band karne ho to SQL Editor: `update public.app_config set value = '1.19.12' where key = 'min_app_version';` (sabko wapas ijazat: `'0.0.0'`).

### Branding
- Admin panel > **Brands** > **+ New Brand**: naam + logo. Teacher ke saamne **Set Brand** (ya Add Teachers me Brand chuno).
- Jis teacher ka brand nahi: app pehle jaisa **Unacademy YT Poll** naam + logo.
- Brand wale teacher: login screen par username type karte hi (~1 sec) uska naam + logo; header, bubble, window title, taskbar icon, "New To <Brand>?".
- Ek baar ka setup: (1) Supabase SQL Editor > `supabase/004_brands.sql` Run. (2) Supabase > Edge Functions > `smart-service` > code me `supabase/functions/admin-users/index.ts` ka poora text paste > Deploy (Verify JWT OFF hi rahe). Admin panel me **Brands** tab apne aap aa jayega.

## v1.21.5: Telegram Report Card (har teacher apne computer par ek baar)

1. Telegram me **@BotFather** kholo → `/newbot` → bot ka naam do (jaise "Maths Wale Bhaiya Reports") → username do (aakhir me `bot`, jaise `MathsWaleReportBot`). BotFather ek **token** dega (`123456789:AAH...`). Ye token kisi ko mat bhejna.
2. Apne channel/group (jaise `t.me/mathsvalebhaiya`) me bot ko **Admin** banao (Channel > Administrators > Add Admin > bot ka username; "Post Messages" ON).
3. App me: 🏆 Hall of Fame > **📤 Telegram Card**
   - Step 1: token paste > **Connect** (✓ @botname dikhega)
   - Step 2: `t.me/mathsvalebhaiya` paste > **Save**. (Private group ho to group me `/start` likho, phir **Find My Group**.)
   - Step 3: **Send Automatically When The Class Ends** ON rakho. **Preview** se card dekh lo, **Send Now** se test karo.
4. Class khatam (app close / Change Class / Sign Out) hote hi card apne aap chala jayega, ek class ka ek hi baar.
   Overall screen par **Send Report Card To Telegram** se kabhi bhi haath se bhej sakte ho.
- Token sirf usi computer par (Windows ki encryption ke saath) rehta hai; server par kuch nahi jata. Doosre studio PC par ek baar fir se setup karna hoga.

## v1.22.0: Telegram (ek central bot, har teacher ka apna channel) + naya look + free resize

### A. Ek baar ka setup (sirf aap, owner)
1. **Bot banao:** Telegram me **@BotFather** → `/newbot` → naam (jaise "Unacademy YT Poll Cards") → username (aakhir me `bot`). BotFather jo **token** de, use kahin save karo. **Ye token kisi ko mat bhejna (mujhe bhi nahi).**
2. **Token Supabase me rakho:** Supabase → **Edge Functions → Secrets** (ya Project Settings → Edge Functions → Secrets) → **Add new secret**: Name `TELEGRAM_BOT_TOKEN`, Value = woh token → Save.
3. **SQL:** Supabase → SQL Editor → `supabase/007_telegram.sql` ka poora text → **Run**.
4. **smart-service update:** Edge Functions → `smart-service` → code me `supabase/functions/admin-users/index.ts` ka poora naya text → **Deploy** (Verify JWT OFF hi rahe).
5. **Naya function:** Edge Functions → **Deploy a new function → Via Editor** → naam bilkul `telegram-send` → code me `supabase/functions/telegram-send/index.ts` ka poora text → Deploy → uski settings me **Verify JWT OFF**.
6. **Cloudflare:** `admin` folder (index.html, _headers, robots.txt) pehle ki tarah New deployment se upload.

### B. Har teacher ke liye ek baar
1. Teacher ke Telegram **channel** me apne bot ko **Admin** banao (Administrators → Add Admin → bot ka username → sirf **Post Messages** ON). **Group** ho to bot ko normal member ki tarah add karna bhi kaafi hai.
2. Admin panel → **Teachers** → teacher par click → neeche **Telegram** box → **Set Telegram** → `t.me/channelname` paste → **Save**. Panel turant check karta hai: ✓ Bot Can Post / ⚠ Bot is not admin there.
3. Bas. Teacher ke app me 🏆 → **Telegram Card** → **Send To Telegram** (sirf haath se; apne aap kabhi nahi jata). 3–5 second me channel me card.
- Limit: ek teacher 45 second me ek card, din me 30 card.
- Private invite link (t.me/+…) nahi chalta: public link, @username ya numeric chat id do.

### C. Resize
- Neeche ke grip se window ko 180×140 tak chhota ya kitna bhi bada kar sakte ho; aapka size har screen par wahi rehta hai.
- ~250 px se patla karne par cheezein dabti nahi, scroll ho jaati hain.
- Grip par **double-tap** = wapas automatic size.
