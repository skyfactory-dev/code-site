/* SkyFactory — titres et descriptions localisés par page.
   Chaque page : tableau dans l'ordre ORDER = [en, es, de, pt, it, ar, zh]. */
"use strict";
const PAGES = {
  "/": [
    ["SkyFactory — Search", "SkyFactory: search for a service, a page, a film or help. Services: website, bot, service and hosting."],
    ["SkyFactory — Buscar", "SkyFactory: busca un servicio, una página, una película o ayuda. Servicios: web, bot, servicio y alojamiento."],
    ["SkyFactory — Suche", "SkyFactory: Suche nach einem Dienst, einer Seite, einem Film oder Hilfe. Dienste: Website, Bot, Service und Hosting."],
    ["SkyFactory — Pesquisa", "SkyFactory: pesquise um serviço, uma página, um filme ou ajuda. Serviços: site, bot, serviço e hospedagem."],
    ["SkyFactory — Ricerca", "SkyFactory: cerca un servizio, una pagina, un film o un aiuto. Servizi: sito, bot, servizio e hosting."],
    ["SkyFactory — البحث", "SkyFactory: ابحث عن خدمة أو صفحة أو فيلم أو مساعدة. الخدمات: موقع، بوت، خدمة واستضافة."],
    ["SkyFactory — 搜索", "SkyFactory：搜索服务、页面、电影或帮助。服务：网站、机器人、服务和托管。"]
  ],
  "/services.html": [
    ["Services — SkyFactory | Website, Bot, Service & Hosting", "Discover SkyFactory services: Acting Studio, SkyBot Tournament, SkyMail and Skypointy. Website, bot, service and hosting."],
    ["Servicios — SkyFactory | Web, Bot, Servicio y Alojamiento", "Descubre los servicios de SkyFactory: Acting Studio, SkyBot Tournament, SkyMail y Skypointy. Web, bot, servicio y alojamiento."],
    ["Dienste — SkyFactory | Website, Bot, Service & Hosting", "Entdecken Sie die SkyFactory-Dienste: Acting Studio, SkyBot Tournament, SkyMail und Skypointy. Website, Bot, Service und Hosting."],
    ["Serviços — SkyFactory | Site, Bot, Serviço e Hospedagem", "Conheça os serviços SkyFactory: Acting Studio, SkyBot Tournament, SkyMail e Skypointy. Site, bot, serviço e hospedagem."],
    ["Servizi — SkyFactory | Sito, Bot, Servizio e Hosting", "Scopri i servizi SkyFactory: Acting Studio, SkyBot Tournament, SkyMail e Skypointy. Sito, bot, servizio e hosting."],
    ["الخدمات — SkyFactory | موقع، بوت، خدمة واستضافة", "اكتشف خدمات SkyFactory: Acting Studio وSkyBot Tournament وSkyMail وSkypointy. موقع وبوت وخدمة واستضافة."],
    ["服务 — SkyFactory | 网站、机器人、服务与托管", "了解 SkyFactory 服务：Acting Studio、SkyBot Tournament、SkyMail 和 Skypointy。网站、机器人、服务和托管。"]
  ],
  "/faq.html": [
    ["FAQ — Frequently asked questions about SkyFactory and its services | SkyFactory", "Answers to common questions about SkyFactory: free services, Acting Studio, SkyBot Tournament, SkyMail, Skypointy, coming-soon films, public videos and feedback."],
    ["FAQ — Preguntas frecuentes sobre SkyFactory y sus servicios | SkyFactory", "Respuestas a preguntas frecuentes sobre SkyFactory: servicios gratuitos, Acting Studio, SkyBot Tournament, SkyMail, Skypointy, películas próximamente, vídeos públicos y opiniones."],
    ["FAQ — Häufige Fragen zu SkyFactory und seinen Diensten | SkyFactory", "Antworten auf häufige Fragen zu SkyFactory: kostenlose Dienste, Acting Studio, SkyBot Tournament, SkyMail, Skypointy, kommende Filme, öffentliche Videos und Feedback."],
    ["FAQ — Perguntas frequentes sobre o SkyFactory e seus serviços | SkyFactory", "Respostas às perguntas frequentes sobre o SkyFactory: serviços gratuitos, Acting Studio, SkyBot Tournament, SkyMail, Skypointy, filmes em breve, vídeos públicos e opiniões."],
    ["FAQ — Domande frequenti su SkyFactory e i suoi servizi | SkyFactory", "Risposte alle domande frequenti su SkyFactory: servizi gratuiti, Acting Studio, SkyBot Tournament, SkyMail, Skypointy, film in arrivo, video pubblici e suggerimenti."],
    ["الأسئلة الشائعة — أسئلة متكررة حول SkyFactory وخدماتها | SkyFactory", "إجابات للأسئلة الشائعة حول SkyFactory: خدمات مجانية، Acting Studio، SkyBot Tournament، SkyMail، Skypointy، أفلام قريبًا، فيديوهات عامة وآراء."],
    ["常见问题 — 关于 SkyFactory 及其服务的问答 | SkyFactory", "关于 SkyFactory 的常见问题解答：免费服务、Acting Studio、SkyBot Tournament、SkyMail、Skypointy、即将上映的电影、公开视频和反馈。"]
  ],
  "/blog/": [
    ["SkyFactory Blog — Acting Studio, SkyBot and Skypointy guides", "SkyFactory guides: create a film with Acting Studio, organize a Discord tournament with SkyBot Tournament and earn points with Skypointy."],
    ["Blog SkyFactory — Guías de Acting Studio, SkyBot y Skypointy", "Guías de SkyFactory: crea una película con Acting Studio, organiza un torneo de Discord con SkyBot Tournament y gana puntos con Skypointy."],
    ["SkyFactory-Blog — Anleitungen für Acting Studio, SkyBot und Skypointy", "SkyFactory-Anleitungen: Film mit Acting Studio erstellen, Discord-Turnier mit SkyBot Tournament organisieren und Punkte mit Skypointy verdienen."],
    ["Blog SkyFactory — Guias de Acting Studio, SkyBot e Skypointy", "Guias SkyFactory: crie um filme com Acting Studio, organize um torneio no Discord com SkyBot Tournament e ganhe pontos com Skypointy."],
    ["Blog SkyFactory — Guide ad Acting Studio, SkyBot e Skypointy", "Guide SkyFactory: crea un film con Acting Studio, organizza un torneo Discord con SkyBot Tournament e guadagna punti con Skypointy."],
    ["مدونة SkyFactory — أدلة Acting Studio وSkyBot وSkypointy", "أدلة SkyFactory: أنشئ فيلمًا مع Acting Studio، ونظم بطولة ديسكورد مع SkyBot Tournament، واكسب نقاطًا مع Skypointy."],
    ["SkyFactory 博客 — Acting Studio、SkyBot 和 Skypointy 指南", "SkyFactory 指南：用 Acting Studio 创作电影，用 SkyBot Tournament 组织 Discord 赛事，用 Skypointy 赚取积分。"]
  ],
  "/acting/": [
    ["Acting Studio — Film creation | SkyFactory", "Acting Studio is a collaborative film creation platform: films, projects, scripts, characters, casting, videos and public film pages."],
    ["Acting Studio — Creación cinematográfica | SkyFactory", "Acting Studio es una plataforma colaborativa de creación cinematográfica: películas, proyectos, guiones, personajes, casting, vídeos y páginas públicas."],
    ["Acting Studio — Filmproduktion | SkyFactory", "Acting Studio ist eine kollaborative Plattform für Filmproduktion: Filme, Projekte, Drehbücher, Figuren, Casting, Videos und öffentliche Filmseiten."],
    ["Acting Studio — Criação cinematográfica | SkyFactory", "Acting Studio é uma plataforma colaborativa de criação cinematográfica: filmes, projetos, roteiros, personagens, casting, vídeos e páginas públicas."],
    ["Acting Studio — Creazione cinematografica | SkyFactory", "Acting Studio è una piattaforma collaborativa di creazione cinematografica: film, progetti, script, personaggi, casting, video e pagine pubbliche."],
    ["Acting Studio — إنتاج الأفلام | SkyFactory", "Acting Studio منصة تعاونية لإنتاج الأفلام: أفلام ومشاريع ونصوص وشخصيات واختبارات تمثيل وفيديوهات وصفحات أفلام عامة."],
    ["Acting Studio — 电影创作 | SkyFactory", "Acting Studio 是一个协作式电影创作平台：电影、项目、剧本、角色、选角、视频和公开电影页面。"]
  ],
  "/acting/download.html": [
    ["Acting Studio — Mobile app & film creation | SkyFactory", "Acting Studio presentation: the collaborative film creation platform and its mobile app. No software file is offered for download."],
    ["Acting Studio — App móvil y creación cinematográfica | SkyFactory", "Presentación de Acting Studio: la plataforma colaborativa de creación cinematográfica y su aplicación móvil. No se ofrece ningún archivo para descargar."],
    ["Acting Studio — Mobile App & Filmproduktion | SkyFactory", "Acting Studio: die kollaborative Filmplattform und ihre mobile App. Es wird keine Software-Datei zum Download angeboten."],
    ["Acting Studio — Aplicativo móvel e criação cinematográfica | SkyFactory", "Apresentação do Acting Studio: a plataforma colaborativa de criação cinematográfica e seu aplicativo móvel. Nenhum arquivo é oferecido para download."],
    ["Acting Studio — App mobile e creazione cinematografica | SkyFactory", "Presentazione di Acting Studio: la piattaforma collaborativa di creazione cinematografica e la sua app mobile. Nessun file viene offerto per il download."],
    ["Acting Studio — تطبيق الجوال وإنتاج الأفلام | SkyFactory", "عرض Acting Studio: المنصة التعاونية لإنتاج الأفلام وتطبيقها للجوال. لا يتم تقديم أي ملف للتنزيل."],
    ["Acting Studio — 移动应用与电影创作 | SkyFactory", "Acting Studio 介绍：协作式电影创作平台及其移动应用。不提供任何软件文件下载。"]
  ],
  "/skybot/": [
    ["SkyBot Tournament — Discord tournament bots | SkyFactory", "SkyBot Tournament: Discord bots to organize gaming tournaments with teams, registration, brackets, scores and rankings."],
    ["SkyBot Tournament — Bots de Discord para torneos | SkyFactory", "SkyBot Tournament: bots de Discord para organizar torneos gaming con equipos, inscripciones, brackets, puntuaciones y clasificaciones."],
    ["SkyBot Tournament — Discord-Bots für Turniere | SkyFactory", "SkyBot Tournament: Discord-Bots für Gaming-Turniere mit Teams, Anmeldung, Brackets, Punkten und Ranglisten."],
    ["SkyBot Tournament — Bots do Discord para torneios | SkyFactory", "SkyBot Tournament: bots do Discord para organizar torneios de games com equipes, inscrições, chaves, pontuações e classificações."],
    ["SkyBot Tournament — Bot Discord per tornei | SkyFactory", "SkyBot Tournament: bot Discord per organizzare tornei gaming con squadre, iscrizioni, tabelloni, punteggi e classifiche."],
    ["SkyBot Tournament — بوتات ديسكورد للبطولات | SkyFactory", "SkyBot Tournament: بوتات ديسكورد لتنظيم بطولات الألعاب مع الفرق والتسجيل وجداول المباريات والنتائج والترتيبات."],
    ["SkyBot Tournament — Discord 赛事机器人 | SkyFactory", "SkyBot Tournament：用于组织游戏赛事的 Discord 机器人，支持队伍、报名、对阵表、比分和排名。"]
  ],
  "/skymail/index.html": [
    ["SkyMail — Free webmail @skyfactory.mailk.us | SkyFactory", "SkyMail: free webmail. Create your @skyfactory.mailk.us address and manage your inbox from your browser."],
    ["SkyMail — Webmail gratis @skyfactory.mailk.us | SkyFactory", "SkyMail: webmail gratuito. Crea tu dirección @skyfactory.mailk.us y gestiona tu correo desde el navegador."],
    ["SkyMail — Kostenloses Webmail @skyfactory.mailk.us | SkyFactory", "SkyMail: kostenloses Webmail. Erstellen Sie Ihre @skyfactory.mailk.us-Adresse und verwalten Sie Ihr Postfach im Browser."],
    ["SkyMail — Webmail grátis @skyfactory.mailk.us | SkyFactory", "SkyMail: webmail gratuito. Crie seu endereço @skyfactory.mailk.us e gerencie sua caixa de entrada pelo navegador."],
    ["SkyMail — Webmail gratuito @skyfactory.mailk.us | SkyFactory", "SkyMail: webmail gratuito. Crea il tuo indirizzo @skyfactory.mailk.us e gestisci la posta dal browser."],
    ["SkyMail — بريد ويب مجاني @skyfactory.mailk.us | SkyFactory", "SkyMail: بريد ويب مجاني. أنشئ عنوان @skyfactory.mailk.us وأدر بريدك من المتصفح."],
    ["SkyMail — 免费网页邮箱 @skyfactory.mailk.us | SkyFactory", "SkyMail：免费网页邮箱。创建您的 @skyfactory.mailk.us 地址，在浏览器中管理收件箱。"]
  ]
  ,
  "/skypointy/": [
    ["Skypointy — Paid surveys & rewards | SkyFactory", "Skypointy: earn virtual points with paid surveys and redeem them for rewards."],
    ["Skypointy — Encuestas remuneradas y recompensas | SkyFactory", "Skypointy: gana puntos virtuales con encuestas remuneradas y canjéalos por recompensas."],
    ["Skypointy — Bezahlte Umfragen & Prämien | SkyFactory", "Skypointy: Verdienen Sie virtuelle Punkte mit bezahlten Umfragen und lösen Sie sie gegen Prämien ein."],
    ["Skypointy — Pesquisas remuneradas e recompensas | SkyFactory", "Skypointy: ganhe pontos virtuais com pesquisas remuneradas e troque por recompensas."],
    ["Skypointy — Sondaggi retribuiti e premi | SkyFactory", "Skypointy: guadagna punti virtuali con sondaggi retribuiti e riscattali in premi."],
    ["Skypointy — استطلاعات مدفوعة ومكافآت | SkyFactory", "Skypointy: اكسب نقاطًا افتراضية عبر استطلاعات مدفوعة واستبدلها بمكافآت."],
    ["Skypointy — 付费调查与奖励 | SkyFactory", "Skypointy：通过付费调查赚取虚拟积分并兑换奖励。"]
  ],
  "/skypointy/accueil.html": [
    ["Skypointy — Paid surveys & rewards | SkyFactory", "Skypointy: take paid surveys, collect virtual points and redeem rewards."],
    ["Skypointy — Encuestas remuneradas y recompensas | SkyFactory", "Skypointy: responde encuestas remuneradas, acumula puntos virtuales y canjea recompensas."],
    ["Skypointy — Bezahlte Umfragen & Prämien | SkyFactory", "Skypointy: bezahlte Umfragen beantworten, virtuelle Punkte sammeln und Prämien einlösen."],
    ["Skypointy — Pesquisas remuneradas e recompensas | SkyFactory", "Skypointy: responda pesquisas remuneradas, acumule pontos virtuais e troque recompensas."],
    ["Skypointy — Sondaggi retribuiti e premi | SkyFactory", "Skypointy: rispondi a sondaggi retribuiti, accumula punti virtuali e riscatta premi."],
    ["Skypointy — استطلاعات مدفوعة ومكافآت | SkyFactory", "Skypointy: أجب عن استطلاعات مدفوعة واجمع نقاطًا افتراضية واستبدلها بمكافآت."],
    ["Skypointy — 付费调查与奖励 | SkyFactory", "Skypointy：参与付费调查、积累虚拟积分并兑换奖励。"]
  ],
  "/skypointy/consentement-actif.html": [
    ["What is active consent? — Skypointy | SkyFactory", "Learn what active consent means on Skypointy: a clear and informed agreement before sharing data with survey partners."],
    ["¿Qué es el consentimiento activo? — Skypointy | SkyFactory", "Descubre qué es el consentimiento activo en Skypointy: una aceptación clara e informada antes de compartir datos con socios de encuestas."],
    ["Was ist aktive Einwilligung? — Skypointy | SkyFactory", "Erfahren Sie, was aktive Einwilligung bei Skypointy bedeutet: eine klare und informierte Zustimmung vor der Weitergabe von Daten an Umfragepartner."],
    ["O que é consentimento ativo? — Skypointy | SkyFactory", "Saiba o que é consentimento ativo no Skypointy: uma concordância clara e informada antes de compartilhar dados com parceiros de pesquisas."],
    ["Che cos'è il consenso attivo? — Skypointy | SkyFactory", "Scopri cosa significa consenso attivo su Skypointy: un accordo chiaro e informato prima di condividere dati con partner di sondaggi."],
    ["ما هي الموافقة النشطة؟ — Skypointy | SkyFactory", "تعرّف على معنى الموافقة النشطة في Skypointy: موافقة واضحة ومستنيرة قبل مشاركة البيانات مع شركاء الاستطلاعات."],
    ["什么是主动同意？— Skypointy | SkyFactory", "了解 Skypointy 的主动同意：在与调查合作伙伴共享数据前，给出明确且知情的同意。"]
  ],
  "/tournely/extension.html": [
    ["Tournely — Matcherino tournament extension & panel | SkyFactory", "Tournely presentation: the tournament management extension and panel for Matcherino. Coming soon, no download file is offered."],
    ["Tournely — Extensión y panel de torneos Matcherino | SkyFactory", "Presentación de Tournely: la extensión y el panel de gestión de torneos para Matcherino. Próximamente, sin archivo de descarga."],
    ["Tournely — Matcherino-Turniererweiterung & Panel | SkyFactory", "Tournely: die Turnierverwaltungs-Erweiterung und das Panel für Matcherino. Demnächst verfügbar, keine Download-Datei."],
    ["Tournely — Extensão e painel de torneios Matcherino | SkyFactory", "Apresentação do Tournely: a extensão e o painel de gestão de torneios para Matcherino. Em breve, sem arquivo para download."],
    ["Tournely — Estensione e pannello tornei Matcherino | SkyFactory", "Presentazione di Tournely: l'estensione e il pannello di gestione tornei per Matcherino. Disponibile presto, nessun file da scaricare."],
    ["Tournely — إضافة ولوحة بطولات Matcherino | SkyFactory", "عرض Tournely: إضافة ولوحة إدارة بطولات Matcherino. قريبًا، دون أي ملف للتنزيل."],
    ["Tournely — Matcherino 赛事扩展与面板 | SkyFactory", "Tournely 介绍：用于 Matcherino 的赛事管理扩展和面板。即将推出，不提供下载文件。"]
  ],
  "/evenements.html": [
    ["Events — SkyFactory tournaments and meetups", "SkyFactory tournaments and community events: Matcherino events organized with SkyBot Tournament."],
    ["Eventos — Torneos y encuentros SkyFactory", "Torneos y eventos de la comunidad SkyFactory: eventos Matcherino organizados con SkyBot Tournament."],
    ["Veranstaltungen — SkyFactory-Turniere und Treffen", "SkyFactory-Turniere und Community-Events: Matcherino-Events, organisiert mit SkyBot Tournament."],
    ["Eventos — Torneios e encontros SkyFactory", "Torneios e eventos da comunidade SkyFactory: eventos Matcherino organizados com SkyBot Tournament."],
    ["Eventi — Tornei e incontri SkyFactory", "Tornei ed eventi della community SkyFactory: eventi Matcherino organizzati con SkyBot Tournament."],
    ["الفعاليات — بطولات ولقاءات SkyFactory", "بطولات وفعاليات مجتمع SkyFactory: فعاليات Matcherino المنظمة مع SkyBot Tournament."],
    ["活动 — SkyFactory 赛事与聚会", "SkyFactory 赛事和社区活动：使用 SkyBot Tournament 组织的 Matcherino 活动。"]
  ],
  "/service.html": [
    ["SkyFactory — Search", "SkyFactory search: find a service, a page, a film or help. Services for your needs: website, bot, service and hosting."],
    ["SkyFactory — Buscar", "Buscador SkyFactory: encuentra un servicio, una página, una película o ayuda. Servicios: web, bot, servicio y alojamiento."],
    ["SkyFactory — Suche", "SkyFactory-Suche: Finden Sie einen Dienst, eine Seite, einen Film oder Hilfe. Dienste: Website, Bot, Service und Hosting."],
    ["SkyFactory — Pesquisa", "Pesquisa SkyFactory: encontre um serviço, uma página, um filme ou ajuda. Serviços: site, bot, serviço e hospedagem."],
    ["SkyFactory — Ricerca", "Ricerca SkyFactory: trova un servizio, una pagina, un film o un aiuto. Servizi: sito, bot, servizio e hosting."],
    ["SkyFactory — البحث", "بحث SkyFactory: اعثر على خدمة أو صفحة أو فيلم أو مساعدة. الخدمات: موقع، بوت، خدمة واستضافة."],
    ["SkyFactory — 搜索", "SkyFactory 搜索：查找服务、页面、电影或帮助。服务：网站、机器人、服务和托管。"]
  ],
  "/coming-soon.html": [
    ["Coming soon — SkyFactory", "This SkyFactory service is coming soon."],
    ["Próximamente — SkyFactory", "Este servicio de SkyFactory estará disponible próximamente."],
    ["Demnächst verfügbar — SkyFactory", "Dieser SkyFactory-Dienst ist bald verfügbar."],
    ["Em breve — SkyFactory", "Este serviço do SkyFactory estará disponível em breve."],
    ["Disponibile presto — SkyFactory", "Questo servizio SkyFactory sarà disponibile presto."],
    ["قريبًا — SkyFactory", "هذه الخدمة من SkyFactory ستكون متاحة قريبًا."],
    ["即将推出 — SkyFactory", "此 SkyFactory 服务即将推出。"]
  ],
  "__404__": [
    ["Page not found (404) — SkyFactory"],
    ["Página no encontrada (404) — SkyFactory"],
    ["Seite nicht gefunden (404) — SkyFactory"],
    ["Página não encontrada (404) — SkyFactory"],
    ["Pagina non trovata (404) — SkyFactory"],
    ["الصفحة غير موجودة (404) — SkyFactory"],
    ["页面未找到 (404) — SkyFactory"]
  ]
  ,
  "/acting/films": [
    ["Available films — Acting Studio | SkyFactory", "Public and coming-soon films created with Acting Studio: posters, genres, directors, trailers and public videos."],
    ["Películas disponibles — Acting Studio | SkyFactory", "Películas públicas y próximamente creadas con Acting Studio: carteles, géneros, directores, tráilers y vídeos públicos."],
    ["Verfügbare Filme — Acting Studio | SkyFactory", "Öffentliche und kommende Filme mit Acting Studio: Poster, Genres, Regie, Trailer und öffentliche Videos."],
    ["Filmes disponíveis — Acting Studio | SkyFactory", "Filmes públicos e em breve criados com Acting Studio: cartazes, gêneros, diretores, trailers e vídeos públicos."],
    ["Film disponibili — Acting Studio | SkyFactory", "Film pubblici e in arrivo creati con Acting Studio: locandine, generi, registi, trailer e video pubblici."],
    ["الأفلام المتاحة — Acting Studio | SkyFactory", "أفلام عامة وقريبًا من إنتاج Acting Studio: ملصقات وأنواع ومخرجون ومقاطع دعائية وفيديوهات عامة."],
    ["可用电影 — Acting Studio | SkyFactory", "使用 Acting Studio 创作的公开及即将上映电影：海报、类型、导演、预告片和公开视频。"]
  ],
  "/skypointy/partenaires/": [
    ["Survey partners — Skypointy | SkyFactory", "Skypointy paid survey partners: each partner offers its own surveys depending on your country."],
    ["Socios de encuestas — Skypointy | SkyFactory", "Socios de encuestas remuneradas de Skypointy: cada socio ofrece sus propias encuestas según tu país."],
    ["Umfragepartner — Skypointy | SkyFactory", "Partner für bezahlte Umfragen von Skypointy: Jeder Partner bietet eigene Umfragen je nach Land."],
    ["Parceiros de pesquisas — Skypointy | SkyFactory", "Parceiros de pesquisas remuneradas do Skypointy: cada parceiro oferece pesquisas conforme seu país."],
    ["Partner sondaggi — Skypointy | SkyFactory", "Partner di sondaggi retribuiti Skypointy: ogni partner offre i propri sondaggi in base al paese."],
    ["شركاء الاستطلاعات — Skypointy | SkyFactory", "شركاء الاستطلاعات المدفوعة في Skypointy: كل شريك يقدم استطلاعاته حسب بلدك."],
    ["调查合作伙伴 — Skypointy | SkyFactory", "Skypointy 付费调查合作伙伴：每个合作伙伴根据您的国家提供调查。"]
  ],
  "/skypointy/recompenses/": [
    ["Rewards — Skypointy | SkyFactory", "All Skypointy rewards to redeem with virtual points: each reward shows the required points and value."],
    ["Recompensas — Skypointy | SkyFactory", "Todas las recompensas de Skypointy para canjear con puntos virtuales: cada una muestra los puntos y el valor."],
    ["Prämien — Skypointy | SkyFactory", "Alle Skypointy-Prämien zum Einlösen mit virtuellen Punkten: Jede Prämie zeigt Punkte und Wert."],
    ["Recompensas — Skypointy | SkyFactory", "Todas as recompensas Skypointy para trocar por pontos virtuais: cada uma mostra os pontos e o valor."],
    ["Premi — Skypointy | SkyFactory", "Tutti i premi Skypointy da riscattare con punti virtuali: ogni premio mostra i punti e il valore."],
    ["المكافآت — Skypointy | SkyFactory", "جميع مكافآت Skypointy لاستبدالها بنقاط افتراضية: كل مكافأة تعرض النقاط والقيمة."],
    ["奖励 — Skypointy | SkyFactory", "所有可用虚拟积分兑换的 Skypointy 奖励：每项奖励显示所需积分和价值。"]
  ],
  "/blog/acting-studio-creer-un-film.html": [
    ["Acting Studio: how to create and produce a film online | SkyFactory", "Guide to creating a film with Acting Studio: projects, script, casting, shooting, videos and public film page."],
    ["Acting Studio: cómo crear y producir una película en línea | SkyFactory", "Guía para crear una película con Acting Studio: proyectos, guion, casting, rodaje, vídeos y página pública."],
    ["Acting Studio: Film online erstellen und produzieren | SkyFactory", "Anleitung zum Erstellen eines Films mit Acting Studio: Projekte, Drehbuch, Casting, Dreh, Videos und öffentliche Filmseite."],
    ["Acting Studio: como criar e produzir um filme online | SkyFactory", "Guia para criar um filme com Acting Studio: projetos, roteiro, casting, gravação, vídeos e página pública."],
    ["Acting Studio: come creare e produrre un film online | SkyFactory", "Guida per creare un film con Acting Studio: progetti, sceneggiatura, casting, riprese, video e pagina pubblica."],
    ["Acting Studio: كيف تنشئ وتنتج فيلمًا عبر الإنترنت | SkyFactory", "دليل لإنشاء فيلم مع Acting Studio: مشاريع، نص، اختبار تمثيل، تصوير، فيديوهات وصفحة عامة للفيلم."],
    ["Acting Studio：如何在线创作和制作电影 | SkyFactory", "使用 Acting Studio 创作电影指南：项目、剧本、选角、拍摄、视频和公开电影页面。"]
  ],
  "/blog/skybot-organiser-un-tournoi-discord.html": [
    ["Organize a Discord tournament with SkyBot Tournament | SkyFactory", "Guide to organizing a Discord gaming tournament with SkyBot Tournament: teams, registrations, brackets, scores and rankings."],
    ["Organiza un torneo de Discord con SkyBot Tournament | SkyFactory", "Guía para organizar un torneo gaming en Discord con SkyBot Tournament: equipos, inscripciones, brackets, puntuaciones y clasificaciones."],
    ["Discord-Turnier mit SkyBot Tournament organisieren | SkyFactory", "Anleitung für ein Gaming-Turnier auf Discord mit SkyBot Tournament: Teams, Anmeldungen, Brackets, Punkte und Ranglisten."],
    ["Organize um torneio no Discord com SkyBot Tournament | SkyFactory", "Guia para organizar um torneio de games no Discord com SkyBot Tournament: equipes, inscrições, chaves, pontuações e classificações."],
    ["Organizza un torneo Discord con SkyBot Tournament | SkyFactory", "Guida per organizzare un torneo gaming su Discord con SkyBot Tournament: squadre, iscrizioni, tabelloni, punteggi e classifiche."],
    ["نظّم بطولة ديسكورد مع SkyBot Tournament | SkyFactory", "دليل لتنظيم بطولة ألعاب على ديسكورد مع SkyBot Tournament: فرق، تسجيلات، جداول، نتائج وترتيبات."],
    ["使用 SkyBot Tournament 组织 Discord 赛事 | SkyFactory", "使用 SkyBot Tournament 组织 Discord 游戏赛事指南：队伍、报名、对阵表、比分和排名。"]
  ],
  "/blog/skypointy-gagner-des-points.html": [
    ["Skypointy: earn points and get rewards | SkyFactory", "Guide to earning points on Skypointy with paid surveys and redeeming them for rewards."],
    ["Skypointy: ganar puntos y obtener recompensas | SkyFactory", "Guía para ganar puntos en Skypointy con encuestas remuneradas y canjearlos por recompensas."],
    ["Skypointy: Punkte verdienen und Prämien erhalten | SkyFactory", "Anleitung, wie Sie mit bezahlten Umfragen Punkte auf Skypointy verdienen und gegen Prämien einlösen."],
    ["Skypointy: ganhar pontos e obter recompensas | SkyFactory", "Guia para ganhar pontos no Skypointy com pesquisas remuneradas e trocá-los por recompensas."],
    ["Skypointy: guadagnare punti e ottenere premi | SkyFactory", "Guida per guadagnare punti su Skypointy con sondaggi retribuiti e riscattarli in premi."],
    ["Skypointy: اكسب النقاط واحصل على المكافآت | SkyFactory", "دليل لكسب النقاط في Skypointy عبر الاستطلاعات المدفوعة واستبدالها بمكافآت."],
    ["Skypointy：赚取积分并获取奖励 | SkyFactory", "通过付费调查在 Skypointy 赚取积分并兑换奖励的指南。"]
  ],
  "/cgu.html": [
    ["Terms of Service — SkyFactory", "SkyFactory terms of service: access rules and use of the site and its services."],
    ["Condiciones Generales de Uso — SkyFactory", "Condiciones de uso de SkyFactory: reglas de acceso y uso del sitio y sus servicios."],
    ["Allgemeine Geschäftsbedingungen — SkyFactory", "SkyFactory-Nutzungsbedingungen: Zugangsregeln und Nutzung der Website und ihrer Dienste."],
    ["Termos de Uso — SkyFactory", "Termos de uso do SkyFactory: regras de acesso e uso do site e de seus serviços."],
    ["Termini di Servizio — SkyFactory", "Termini di servizio SkyFactory: regole di accesso e utilizzo del sito e dei suoi servizi."],
    ["شروط الاستخدام — SkyFactory", "شروط استخدام SkyFactory: قواعد الوصول واستخدام الموقع وخدماته."],
    ["服务条款 — SkyFactory", "SkyFactory 服务条款：网站及其服务的访问和使用规则。"]
  ],
  "/reglement.html": [
    ["Rules — SkyFactory", "SkyFactory rules: code of conduct to follow and possible sanctions."],
    ["Normas — SkyFactory", "Normas de SkyFactory: reglas de conducta y posibles sanciones."],
    ["Regeln — SkyFactory", "SkyFactory-Regeln: Verhaltensregeln und mögliche Sanktionen."],
    ["Regras — SkyFactory", "Regras do SkyFactory: código de conduta e possíveis sanções."],
    ["Regole — SkyFactory", "Regole di SkyFactory: codice di condotta e possibili sanzioni."],
    ["القواعد — SkyFactory", "قواعد SkyFactory: مدونة السلوك والعقوبات المحتملة."],
    ["规则 — SkyFactory", "SkyFactory 规则：行为准则和可能的处罚。"]
  ],
  "/conditions.html": [
    ["Terms of use — SkyFactory", "SkyFactory terms of use: practical conditions for using the services every day."],
    ["Condiciones de uso — SkyFactory", "Condiciones de uso de SkyFactory: condiciones prácticas para usar los servicios a diario."],
    ["Nutzungsbedingungen — SkyFactory", "Nutzungsbedingungen von SkyFactory: praktische Bedingungen für die tägliche Nutzung der Dienste."],
    ["Termos de uso — SkyFactory", "Termos de uso do SkyFactory: condições práticas para usar os serviços no dia a dia."],
    ["Termini di utilizzo — SkyFactory", "Termini di utilizzo SkyFactory: condizioni pratiche per usare i servizi ogni giorno."],
    ["شروط الاستخدام — SkyFactory", "شروط استخدام SkyFactory: الشروط العملية لاستخدام الخدمات يوميًا."],
    ["使用条款 — SkyFactory", "SkyFactory 使用条款：日常使用服务的实际条件。"]
  ],
  "/privacy.html": [
    ["Privacy Policy — SkyFactory", "SkyFactory privacy policy: what data is collected, why, and how to manage it."],
    ["Política de Privacidad — SkyFactory", "Política de privacidad de SkyFactory: qué datos se recopilan, para qué y cómo gestionarlos."],
    ["Datenschutzerklärung — SkyFactory", "SkyFactory-Datenschutzerklärung: welche Daten erhoben werden, warum und wie Sie sie verwalten."],
    ["Política de Privacidade — SkyFactory", "Política de privacidade do SkyFactory: quais dados são coletados, por quê e como gerenciá-los."],
    ["Informativa sulla Privacy — SkyFactory", "Informativa privacy SkyFactory: quali dati vengono raccolti, perché e come gestirli."],
    ["سياسة الخصوصية — SkyFactory", "سياسة خصوصية SkyFactory: ما البيانات التي تُجمع ولماذا وكيف تديرها."],
    ["隐私政策 — SkyFactory", "SkyFactory 隐私政策：收集哪些数据、为何收集以及如何管理。"]
  ],
  "/remboursement.html": [
    ["Refund Policy — SkyFactory", "SkyFactory refund policy: conditions and procedure for refunds."],
    ["Política de Reembolso — SkyFactory", "Política de reembolso de SkyFactory: condiciones y procedimiento para reembolsos."],
    ["Rückerstattungsrichtlinie — SkyFactory", "SkyFactory-Rückerstattungsrichtlinie: Bedingungen und Verfahren für Erstattungen."],
    ["Política de Reembolso — SkyFactory", "Política de reembolso do SkyFactory: condições e procedimento para reembolsos."],
    ["Politica di Rimborso — SkyFactory", "Politica di rimborso SkyFactory: condizioni e procedura per i rimborsi."],
    ["سياسة الاسترداد — SkyFactory", "سياسة استرداد SkyFactory: الشروط والإجراءات لاسترداد المبالغ."],
    ["退款政策 — SkyFactory", "SkyFactory 退款政策：退款条件和流程。"]
  ]
  ,
  "/security.html": [
    ["Account security — SkyFactory", "Account security on SkyFactory: sessions, login history and protection tips."],
    ["Seguridad de la cuenta — SkyFactory", "Seguridad de la cuenta en SkyFactory: sesiones, historial de inicio de sesión y consejos de protección."],
    ["Kontosicherheit — SkyFactory", "Kontosicherheit bei SkyFactory: Sitzungen, Anmeldeverlauf und Sicherheitstipps."],
    ["Segurança da conta — SkyFactory", "Segurança da conta no SkyFactory: sessões, histórico de login e dicas de proteção."],
    ["Sicurezza dell'account — SkyFactory", "Sicurezza dell'account su SkyFactory: sessioni, cronologia accessi e consigli di protezione."],
    ["أمان الحساب — SkyFactory", "أمان الحساب في SkyFactory: الجلسات وسجل تسجيل الدخول ونصائح الحماية."],
    ["账户安全 — SkyFactory", "SkyFactory 账户安全：会话、登录记录和保护提示。"]
  ],
  "/status.html": [
    ["Service status — SkyFactory", "Real-time status of SkyFactory services: Acting Studio, SkyBot Tournament, SkyMail, Skypointy and the site."],
    ["Estado de los servicios — SkyFactory", "Estado en tiempo real de los servicios SkyFactory: Acting Studio, SkyBot Tournament, SkyMail, Skypointy y el sitio."],
    ["Dienststatus — SkyFactory", "Echtzeitstatus der SkyFactory-Dienste: Acting Studio, SkyBot Tournament, SkyMail, Skypointy und die Website."],
    ["Status dos serviços — SkyFactory", "Status em tempo real dos serviços SkyFactory: Acting Studio, SkyBot Tournament, SkyMail, Skypointy e o site."],
    ["Stato dei servizi — SkyFactory", "Stato in tempo reale dei servizi SkyFactory: Acting Studio, SkyBot Tournament, SkyMail, Skypointy e il sito."],
    ["حالة الخدمات — SkyFactory", "حالة خدمات SkyFactory في الوقت الفعلي: Acting Studio وSkyBot Tournament وSkyMail وSkypointy والموقع."],
    ["服务状态 — SkyFactory", "SkyFactory 服务的实时状态：Acting Studio、SkyBot Tournament、SkyMail、Skypointy 和网站。"]
  ],
  "/annonceur.html": [
    ["SkyAds — Advertiser area | SkyFactory", "SkyAds advertiser area: manage your advertising campaigns on SkyFactory."],
    ["SkyAds — Área del anunciante | SkyFactory", "Área del anunciante de SkyAds: gestiona tus campañas publicitarias en SkyFactory."],
    ["SkyAds — Werbetreibendenbereich | SkyFactory", "SkyAds-Werbetreibendenbereich: Verwalten Sie Ihre Werbekampagnen auf SkyFactory."],
    ["SkyAds — Área do anunciante | SkyFactory", "Área do anunciante SkyAds: gerencie suas campanhas publicitárias no SkyFactory."],
    ["SkyAds — Area inserzionisti | SkyFactory", "Area inserzionisti SkyAds: gestisci le tue campagne pubblicitarie su SkyFactory."],
    ["SkyAds — مساحة المعلن | SkyFactory", "مساحة المعلن في SkyAds: أدر حملاتك الإعلانية على SkyFactory."],
    ["SkyAds — 广告主专区 | SkyFactory", "SkyAds 广告主专区：在 SkyFactory 管理您的广告活动。"]
  ],
  "/publisher.html": [
    ["SkyAds — Publisher area | SkyFactory", "SkyAds publisher area: display ads and track your earnings with SkyFactory."],
    ["SkyAds — Área del publisher | SkyFactory", "Área de publisher de SkyAds: muestra anuncios y sigue tus ingresos con SkyFactory."],
    ["SkyAds — Publisher-Bereich | SkyFactory", "SkyAds-Publisher-Bereich: Anzeigen schalten und Ihre Einnahmen mit SkyFactory verfolgen."],
    ["SkyAds — Área do publisher | SkyFactory", "Área do publisher SkyAds: exiba anúncios e acompanhe seus ganhos com o SkyFactory."],
    ["SkyAds — Area publisher | SkyFactory", "Area publisher SkyAds: mostra annunci e monitora i tuoi guadagni con SkyFactory."],
    ["SkyAds — مساحة الناشر | SkyFactory", "مساحة الناشر في SkyAds: اعرض الإعلانات وتابع أرباحك مع SkyFactory."],
    ["SkyAds — 发布商专区 | SkyFactory", "SkyAds 发布商专区：展示广告并跟踪您的收益。"]
  ],
  "/acting/notes.html": [
    ["Release notes — Acting Studio | SkyFactory", "Acting Studio release notes: new features, fixes and improvements."],
    ["Notas de versión — Acting Studio | SkyFactory", "Notas de versión de Acting Studio: novedades, correcciones y mejoras."],
    ["Versionshinweise — Acting Studio | SkyFactory", "Acting Studio Versionshinweise: neue Funktionen, Korrekturen und Verbesserungen."],
    ["Notas de versão — Acting Studio | SkyFactory", "Notas de versão do Acting Studio: novidades, correções e melhorias."],
    ["Note di rilascio — Acting Studio | SkyFactory", "Note di rilascio di Acting Studio: novità, correzioni e miglioramenti."],
    ["ملاحظات الإصدار — Acting Studio | SkyFactory", "ملاحظات إصدار Acting Studio: ميزات جديدة وإصلاحات وتحسينات."],
    ["版本说明 — Acting Studio | SkyFactory", "Acting Studio 版本说明：新功能、修复和改进。"]
  ],
  "/acting/login.html": [
    ["Sign in — Acting Studio | SkyFactory", "Sign in to Acting Studio to manage your films, scripts, castings and videos."],
    ["Iniciar sesión — Acting Studio | SkyFactory", "Inicia sesión en Acting Studio para gestionar tus películas, guiones, castings y vídeos."],
    ["Anmelden — Acting Studio | SkyFactory", "Melden Sie sich bei Acting Studio an, um Filme, Drehbücher, Castings und Videos zu verwalten."],
    ["Entrar — Acting Studio | SkyFactory", "Entre no Acting Studio para gerenciar seus filmes, roteiros, castings e vídeos."],
    ["Accedi — Acting Studio | SkyFactory", "Accedi ad Acting Studio per gestire film, sceneggiature, casting e video."],
    ["تسجيل الدخول — Acting Studio | SkyFactory", "سجّل الدخول إلى Acting Studio لإدارة أفلامك ونصوصك واختبارات التمثيل والفيديوهات."],
    ["登录 — Acting Studio | SkyFactory", "登录 Acting Studio 管理您的电影、剧本、选角和视频。"]
  ],
  "/skybot/login.html": [
    ["Sign in — SkyBot Tournament | SkyFactory", "Sign in to SkyBot Tournament to manage your Discord tournaments, teams and rankings."],
    ["Iniciar sesión — SkyBot Tournament | SkyFactory", "Inicia sesión en SkyBot Tournament para gestionar tus torneos de Discord, equipos y clasificaciones."],
    ["Anmelden — SkyBot Tournament | SkyFactory", "Melden Sie sich bei SkyBot Tournament an, um Discord-Turniere, Teams und Ranglisten zu verwalten."],
    ["Entrar — SkyBot Tournament | SkyFactory", "Entre no SkyBot Tournament para gerenciar seus torneios do Discord, equipes e classificações."],
    ["Accedi — SkyBot Tournament | SkyFactory", "Accedi a SkyBot Tournament per gestire tornei Discord, squadre e classifiche."],
    ["تسجيل الدخول — SkyBot Tournament | SkyFactory", "سجّل الدخول إلى SkyBot Tournament لإدارة بطولات ديسكورد وفرقك وترتيباتك."],
    ["登录 — SkyBot Tournament | SkyFactory", "登录 SkyBot Tournament 管理您的 Discord 赛事、队伍和排名。"]
  ],
  "/login.html": [
    ["Sign in — SkyFactory", "Sign in to your SkyFactory account."],
    ["Iniciar sesión — SkyFactory", "Inicia sesión en tu cuenta de SkyFactory."],
    ["Anmelden — SkyFactory", "Melden Sie sich bei Ihrem SkyFactory-Konto an."],
    ["Entrar — SkyFactory", "Entre na sua conta SkyFactory."],
    ["Accedi — SkyFactory", "Accedi al tuo account SkyFactory."],
    ["تسجيل الدخول — SkyFactory", "سجّل الدخول إلى حسابك في SkyFactory."],
    ["登录 — SkyFactory", "登录您的 SkyFactory 账户。"]
  ]
};
if (typeof module !== "undefined" && module.exports) module.exports = { PAGES };
