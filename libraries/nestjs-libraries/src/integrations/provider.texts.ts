// What the channels and the publishing workflow say about a post or a new
// connection, in English in the code and here as the person reads it. The key is
// the whole sentence: a new one without a translation stays as the provider wrote it.
const italian: Record<string, string> = {
  'Unknown Error':
    "Non sappiamo il motivo. Riprova e, se succede ancora, contatta l'assistenza",
  'We could not read the media for this post, so it was not published':
    'Non siamo riusciti a leggere il file del post, quindi non è stato pubblicato',
  'Could not determine the media size for upload':
    'Non siamo riusciti a leggere la dimensione del file',
  'The media for this post is not in the upload directory, so it was not published':
    'Il file del post non è nella libreria, quindi non è stato pubblicato',
  'Please review our URL ownership verification rules at https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide/#pull_from_url.':
    "TikTok non riconosce l'indirizzo da cui arrivano i file. Contatta l'assistenza",
  'Could not read the media for upload':
    'Non siamo riusciti a leggere il file da caricare',
  '[Brand Folio] Your latest notifications': 'Le ultime notizie sui tuoi post',
  'Refresh channel needed':
    'Il post non è uscito: il canale era da ricollegare',
  'Channel disabled': 'Il post non è uscito: il canale era disattivato',
  'No Post': 'Il post non esiste più',
  'Already posted': 'Il post era già uscito',
  'Could not confirm the post status':
    'Non siamo riusciti a sapere se il post è uscito. Controlla sul canale prima di pubblicarlo di nuovo',
  'Could not publish after several attempts':
    'Non siamo riusciti a pubblicarlo dopo diversi tentativi. Controlla sul canale prima di riprovare',
  'The connection of this channel was not finished. Please finish connecting it and select the page or account to post to, then try again.':
    "Il collegamento del canale non è finito. Completalo, scegli la pagina o l'account e riprova.",
  'You do not have enough posts left on this channel this month. Please buy a pack of posts or upgrade your subscription, then try again.':
    'Questo mese non hai abbastanza post su questo canale. Compra un pacchetto di post o passa a un piano più grande, poi riprova.',
  'You have published all the posts your plan includes this month. Please upgrade your subscription, or schedule this post for next month.':
    'Hai usato tutti i post del tuo piano per questo mese. Passa a un piano più grande o programma questo post per il mese prossimo.',
  'Could not determine the video size for Bluesky upload':
    'Non siamo riusciti a leggere la dimensione del video per Bluesky',
  'Could not upload video, job failed':
    'Il caricamento del video non è riuscito',
  'Video upload timed out, job did not complete':
    'Il caricamento del video ha impiegato troppo tempo',
  'Bluesky may have already published this post, please check your account before posting again to avoid duplicates':
    'Il post potrebbe essere già uscito su Bluesky: controlla il tuo profilo prima di pubblicarlo di nuovo',
  'Bluesky rejected the post, nothing was published, please check the content and try again':
    'Bluesky ha rifiutato il post e non è uscito niente. Controlla il contenuto e riprova',
  'Canonical URL already exists':
    "C'è già un articolo con questo indirizzo originale",
  "Bot doesn't have access to this channel":
    'Il bot non può entrare in questo canale',
  'Bot lacks permission to send messages in this channel':
    'Il bot non ha il permesso di scrivere in questo canale',
  'Channel no longer exists': 'Il canale non esiste più',
  "Attachment exceeds Discord's size limit":
    "L'allegato è troppo grande per Discord",
  'Rate limited by Discord': 'Troppi messaggi in poco tempo su Discord',
  'Discord rejected the configured bot token, reconnecting will not help':
    "Discord ha rifiutato il bot. Ricollegare il canale non serve: contatta l'assistenza",
  'Please re-authenticate your Facebook account':
    'Ricollega il tuo account Facebook',
  'Access token has been revoked, please re-authenticate':
    "L'accesso è stato tolto. Ricollega il canale",
  'Brand Folio is not authorized to publish as this page, please reconnect the channel':
    'Brand Folio non può pubblicare su questa Pagina. Ricollega il canale',
  'Facebook rejected the post due to missing permissions. Make sure your Facebook account has full content access to the Page, then reconnect the channel.':
    'Facebook ha rifiutato il post perché manca un permesso. Controlla che il tuo account possa gestire i contenuti della Pagina, poi ricollega il canale.',
  'Photos should be smaller than 4 MB and saved as JPG, PNG':
    'Le foto devono pesare meno di 4 MB ed essere JPG o PNG',
  'You are posting too fast, please slow down':
    "Stai pubblicando troppo in fretta. Aspetta un po' e riprova",
  'Content flagged as abusive by Facebook':
    'Facebook ha segnalato il contenuto come non ammesso',
  'Facebook requires a security check before you can post. Open Facebook to complete it, then try again.':
    'Facebook chiede un controllo di sicurezza. Apri Facebook, completalo e riprova.',
  'Invalid file': 'File non valido',
  'Content violates Facebook Community Standards':
    'Il contenuto non rispetta le regole di Facebook',
  'Page publishing authorization required, please re-authenticate':
    "Serve l'autorizzazione a pubblicare sulla Pagina. Ricollega il canale",
  'These photos were already posted.': 'Queste foto sono già state pubblicate.',
  'Cannot post Facebook.com links':
    'Non si possono pubblicare link di facebook.com',
  'Invalid URL format in post content': "C'è un link scritto male nel testo",
  'Invalid content format': 'Il formato del contenuto non va bene',
  'For security reasons, your account has limited access to the site for a few days':
    'Per sicurezza Facebook ha limitato il tuo account per qualche giorno',
  'Post content is too long': 'Il testo del post è troppo lungo',
  'Facebook service temporarily unavailable':
    'Facebook per ora non risponde. Riprova più tardi',
  'Confirm your identity before you can publish as this Page. Open the Facebook app on your phone and follow the instructions':
    "Devi confermare la tua identità per pubblicare su questa Pagina. Apri l'app di Facebook sul telefono e segui le istruzioni",
  'Facebook return: No permission to publish the video':
    'Facebook dice che manca il permesso di pubblicare il video',
  'Facebook is asking you to resolve a security check. Log in at facebook.com, complete it, then try again':
    'Facebook chiede un controllo di sicurezza. Entra in facebook.com, completalo e riprova',
  'Your Facebook user no longer has a role on this Page. Ask a Page admin to grant you a role, then reconnect the channel':
    'Il tuo account Facebook non ha più un ruolo su questa Pagina. Chiedilo a chi la amministra, poi ricollega il canale',
  'Facebook Page permissions are missing, please reconnect the channel and allow all permissions':
    'Mancano dei permessi sulla Pagina. Ricollega il canale e accetta tutti i permessi',
  'The Facebook Page or post this was targeting no longer exists, please reconnect the channel and schedule again':
    'La Pagina o il post di Facebook non esiste più. Ricollega il canale e programma di nuovo',
  'Facebook is temporarily unavailable, please try again later':
    'Facebook per ora non risponde. Riprova più tardi',
  'Access token expired, please re-authenticate':
    "L'accesso è scaduto. Ricollega il canale",
  'An unknown error occurred, please try again later or contact support':
    "Errore sconosciuto. Riprova più tardi o contatta l'assistenza",
  'Video processing failed': "L'elaborazione del video non è riuscita",
  'Facebook may have already published part of the story, please check your page before posting again to avoid duplicates':
    'Una parte della storia potrebbe essere già uscita su Facebook: controlla la Pagina prima di pubblicarla di nuovo',
  'Video processing timed out':
    "L'elaborazione del video ha impiegato troppo tempo",
  'Facebook did not confirm the change':
    'Facebook non ha confermato la modifica',
  'Please re-authenticate your Google My Business account':
    "Ricollega il tuo profilo dell'attività su Google",
  'Token expired or invalid, please reconnect your YouTube account.':
    "L'accesso è scaduto. Ricollega il canale.",
  'Permission denied. Please ensure you have access to this business location.':
    'Permesso negato. Controlla di poter gestire questa sede.',
  'Business location not found. It may have been deleted.':
    'La sede non esiste. Forse è stata cancellata.',
  'Invalid post content. Please check your post details.':
    "C'è qualcosa che non va nel post. Controlla i dettagli.",
  'Rate limit exceeded. Please try again later.':
    'Troppe richieste in poco tempo. Riprova più tardi.',
  'Google rejected this post for a content policy violation. Please review the post content and try again.':
    'Google ha rifiutato il post perché non rispetta le sue regole. Controlla il contenuto e riprova.',
  'Google did not confirm the post creation. Please try again.':
    'Google non ha confermato il post. Riprova.',
  'Hashnode could not publish the post':
    'Hashnode non è riuscito a pubblicare il post',
  'An unknown error occurred, please try again later':
    'Errore sconosciuto. Riprova più tardi',
  "This account doesn't support Trial Reels":
    'Questo account non può usare i Reel di prova',
  'Instagram Trial Reel publish limit reached for this account, please try again later or publish the post as a regular Reel':
    'Hai raggiunto il limite dei Reel di prova. Riprova più tardi o pubblicalo come Reel normale',
  'Something is wrong with your connected user, please re-authenticate':
    "C'è un problema con l'account collegato. Ricollega il canale",
  'Your Instagram account is not a business account, please convert it to a business account':
    'Il tuo account Instagram non è professionale. Passa a un account professionale e ricollega il canale',
  'You session has been invalidated, this can usually happen from frequent posting, please re-authenticate, and wait 1-2 days before posting again':
    'Instagram ha chiuso la sessione, di solito perché si pubblica troppo spesso. Ricollega il canale e aspetta 1 o 2 giorni prima di pubblicare',
  'Instagram user is restricted': 'Instagram ha limitato questo account',
  'Timeout downloading media, please try again':
    'Instagram ha impiegato troppo tempo a scaricare il file. Riprova',
  'Media expired, please upload again': 'Il file è scaduto. Caricalo di nuovo',
  'Failed to create media, please try again':
    'Instagram non è riuscito a preparare il file. Riprova',
  "Instagram failed to upload the video. If it exceeds Instagram's limits (300MB, 1920px width, 25Mbps bitrate), export a smaller version and try again":
    'Instagram non è riuscito a caricare il video. Se supera i limiti (300 MB, 1920 px di larghezza, 25 Mbps), esportalo più piccolo e riprova',
  'Media fetch failed, please try again':
    'Instagram non è riuscito a scaricare il file. Riprova',
  'Invalid thumbnail offset for video':
    'Il momento scelto per la copertina non va bene per questo video',
  'Unsupported video format': 'Il formato del video non è accettato',
  'Unknown media type': 'Tipo di file sconosciuto',
  'Media not found, please upload again':
    'Il file non si trova. Caricalo di nuovo',
  'Media builder expired, please try again':
    'La preparazione del file è scaduta. Riprova',
  'Carousel validation failed': 'Il carosello non è stato accettato',
  'Caption is too long': 'Il testo è troppo lungo',
  'Product tag positions not supported for videos':
    'Nei video non si può scegliere la posizione dei prodotti',
  'Product tag positions required for photos':
    'Nelle foto serve la posizione dei prodotti',
  'Product tag validation failed':
    'I prodotti collegati non sono stati accettati',
  'Too many product tags': 'Troppi prodotti collegati',
  'Image is too large': "L'immagine è troppo grande",
  'Unsupported image format': "Il formato dell'immagine non è accettato",
  'Aspect ratio not supported, must be between 4:5 to 1.91:1':
    "Le proporzioni dell'immagine non vanno bene: servono tra 4:5 e 1,91:1",
  'Page posting for today is limited, please try again tomorrow':
    'Per oggi hai raggiunto il limite di post. Riprova domani',
  'You have reached the maximum of 25 posts per day, allowed for your account':
    'Hai raggiunto il massimo di 25 post al giorno per il tuo account',
  'Facebook rejected the post due to missing permissions. Make sure your Facebook account has full content access to the Page linked to this Instagram account, then reconnect the channel.':
    'Il post è stato rifiutato perché manca un permesso. Controlla che il tuo account Facebook possa gestire i contenuti della Pagina collegata a questo Instagram, poi ricollega il canale.',
  'Not enough permissions to post':
    'Mancano i permessi per pubblicare. Ricollega il canale',
  'Instagram requires you to log in at instagram.com and follow its instructions before posting can resume. After that, please reconnect this channel.':
    'Instagram chiede di entrare in instagram.com e seguire le sue istruzioni. Poi ricollega il canale.',
  'The account is missing some permissions to perform this action, please re-add the account and allow all permissions':
    "All'account mancano dei permessi. Ricollegalo e accettali tutti",
  'Invalid Instagram image resolution max: 1920x1080px':
    "L'immagine è troppo grande: al massimo 1920x1080 px",
  'Instagram blocked your request': 'Instagram ha bloccato la richiesta',
  'Instagram detected that your post is spam, please try again with different content':
    'Instagram ha preso il post per spam. Riprova con un contenuto diverso',
  'Instagram could not process this video. If you attached audio to a video that has no sound track, set the original video volume to 0 and try again':
    'Instagram non è riuscito a elaborare il video. Se hai aggiunto un audio a un video senza suono, metti a 0 il volume originale e riprova',
  'Instagram could not process the video, please check the video format, duration and resolution and try again':
    'Instagram non è riuscito a elaborare il video. Controlla formato, durata e risoluzione e riprova',
  'Instagram Video download failed':
    'Instagram non è riuscito a scaricare il video',
  'Instagram carousel should have between 2 and 20 media attachments':
    'Un carosello di Instagram deve avere da 2 a 20 file',
  'Instagram media was not ready for publishing, please try again':
    'Il file non era ancora pronto su Instagram. Riprova',
  'One of the collaborators could not be tagged, please check the username is correct, the account is public, and that it allows collaborator invites':
    "Non è stato possibile invitare uno dei collaboratori. Controlla che il nome sia giusto, che l'account sia pubblico e che accetti gli inviti",
  'Collaborators are not allowed for carousel':
    'Nei caroselli non si possono aggiungere collaboratori',
  'Instagram could not process the media':
    'Instagram non è riuscito a elaborare il file',
  'Media processing timed out':
    "L'elaborazione del file ha impiegato troppo tempo",
  'Lemmy rate limit reached, please try again later':
    'Troppe richieste a Lemmy. Riprova più tardi',
  'Lemmy session is no longer valid, please reconnect the channel':
    "L'accesso a Lemmy è scaduto. Ricollega il canale",
  'This account is banned on the Lemmy instance':
    'Questo account è bloccato sul server Lemmy',
  'The selected Lemmy community no longer exists, please pick another one':
    "La comunità scelta su Lemmy non esiste più. Scegline un'altra",
  'The Lemmy instance blocks the URL in this post':
    'Il server Lemmy non accetta il link di questo post',
  'The selected Lemmy community or post was deleted':
    'La comunità o il post su Lemmy è stato cancellato',
  'This Lemmy post is locked, comments cannot be added':
    'Questo post di Lemmy è chiuso: non si possono aggiungere commenti',
  'This channel is not linked to a LinkedIn page. Please finish connecting it and select a page.':
    'Questo canale non ha ancora una pagina LinkedIn. Finisci di collegarlo e scegli la pagina.',
  'Unable to obtain activity': 'LinkedIn non ha risposto come previsto',
  'Resource is forbidden': 'LinkedIn non dà il permesso per questa azione',
  'Error posting to LinkedIn': 'LinkedIn non è riuscito a pubblicare il post',
  'LinkedIn may have already published this post, please check your account before posting again to avoid duplicates':
    'Il post potrebbe essere già uscito su LinkedIn: controlla il tuo profilo prima di pubblicarlo di nuovo',
  'LinkedIn kept failing the media status check, nothing was published, please try again':
    'LinkedIn non è riuscito a controllare il file e non è uscito niente. Riprova',
  'LinkedIn took too long to process the media, please try again':
    'LinkedIn ha impiegato troppo tempo a elaborare il file. Riprova',
  'Your login is currently disabled': 'Il tuo accesso a Mastodon è disattivato',
  'The media was still processing when the post was published, please try again':
    'Il file non era ancora pronto. Riprova',
  'The uploaded media expired before the post was published, please post again':
    'Il file caricato è scaduto prima di pubblicare. Pubblica di nuovo',
  'The media took too long to process, please try again':
    "L'elaborazione del file ha impiegato troppo tempo. Riprova",
  'Rate limited, retrying...': 'Troppe richieste in poco tempo',
  'Insufficient permissions for this action':
    'Mancano i permessi per questa azione',
  'You can upload a maximum of 5 images per post on Pinterest.':
    'Su Pinterest puoi caricare al massimo 5 immagini per post.',
  'Pinterest reported a temporary error on their side. Please try posting again.':
    'Pinterest ha avuto un problema temporaneo. Riprova.',
  'Pinterest was unable to reach the URL provided. Please check the link and try again.':
    'Pinterest non è riuscito ad aprire il link. Controllalo e riprova.',
  'The board ID must be a numeric string. Please check the board ID format.':
    'La bacheca scelta non è valida. Sceglila di nuovo.',
  'The specified board was not found. Please check the board ID.':
    "La bacheca scelta non esiste. Scegline un'altra.",
  'The connected Pinterest account is not permitted to post to this board. Please check the board ID and that the account owns or can write to the board.':
    'Il tuo account Pinterest non può pubblicare in questa bacheca. Scegline una tua.',
  'Pinterest blocked the link of this pin because it may lead to spam. Please check the link, or contact Pinterest about your website.':
    'Pinterest ha bloccato il link di questo Pin perché lo considera spam. Controlla il link o scrivi a Pinterest per il tuo sito.',
  'When uploading a video, you must add also an image to be used as a cover image.':
    "Con un video serve anche un'immagine di copertina.",
  'Pinterest may have already published this pin, please check your account before posting again to avoid duplicates':
    'Il Pin potrebbe essere già uscito: controlla il tuo profilo Pinterest prima di pubblicarlo di nuovo',
  'The file is corrupted and cannot be uploaded':
    'Il file è rovinato e non si può caricare',
  'The file took too long to process, please try again':
    "L'elaborazione del file ha impiegato troppo tempo. Riprova",
  'Reddit media upload did not return a location':
    'Reddit non è riuscito a caricare il file',
  'Reddit took too long to answer, please check your account before posting again':
    'Reddit ha impiegato troppo tempo a rispondere: controlla il tuo profilo prima di pubblicare di nuovo',
  "You can't post to this channel": 'Non puoi pubblicare in questo canale',
  'Cannot post to this label': 'Non puoi pubblicare con questa etichetta',
  'Failed to upload the media file': 'Il caricamento del file non è riuscito',
  'Slack rejected the request': 'Slack ha rifiutato la richiesta',
  'Telegram could not download your media file, please check the file and try again':
    'Telegram non è riuscito a scaricare il file. Controllalo e riprova',
  'Threads access token expired':
    "L'accesso a Threads è scaduto. Ricollega il canale",
  'Error from Meta: We restrict certain activity to protect our community':
    'Meta ha limitato questa azione per proteggere la sua comunità',
  'User restricted': "L'account è limitato",
  'Threads rejected the link in this post as an invalid link attachment, please check the link and try again':
    'Threads non ha accettato il link di questo post. Controllalo e riprova',
  "One of the media URLs is invalid or inaccessible, make sure it's being uploaded to the media library first":
    'Uno dei file non si può aprire. Caricalo prima nella libreria',
  'Threads could not find the media container yet, please try again in a few seconds':
    'Threads non aveva ancora il file pronto. Riprova tra qualche secondo',
  'Post text exceeds 500 characters limit': 'Il testo supera i 500 caratteri',
  'Threads could not process the media, please check the media format and try again':
    'Threads non è riuscito a elaborare il file. Controlla il formato e riprova',
  'Threads took too long to process the media, please try again':
    'Threads ha impiegato troppo tempo a elaborare il file. Riprova',
  'Access token invalid, please re-authenticate your TikTok account':
    "L'accesso a TikTok non è più valido. Ricollega il canale",
  'TikTok API rate limit exceeded, please try again later':
    'Troppe richieste a TikTok. Riprova più tardi',
  'File format is invalid, please check video specifications':
    'Il formato del file non va bene. Controlla il video',
  'Video duration is invalid, please check video specifications':
    'La durata del video non va bene per TikTok',
  'Video frame rate is invalid, please check video specifications':
    'I fotogrammi al secondo del video non vanno bene per TikTok',
  'Failed to pull video from URL, please check the URL':
    'TikTok non è riuscito a scaricare il video',
  'Failed to pull photo from URL, please check the URL':
    'TikTok non è riuscito a scaricare la foto',
  'Account banned from posting, please check TikTok account status':
    'Questo account TikTok non può pubblicare. Controlla il suo stato su TikTok',
  'TikTok detected potential spam in the post text':
    'TikTok ha preso il testo per spam',
  'TikTok says your daily post limit reached, please try again tomorrow':
    'Hai raggiunto il limite di post al giorno su TikTok. Riprova domani',
  'TikTok detected potential spam': 'TikTok ha preso il post per spam',
  'TikTok daily user limit reached, please try again tomorrow':
    'Per oggi TikTok non accetta altri post da Brand Folio. Riprova domani',
  'The media domain is not a verified URL property of the TikTok app':
    "TikTok non riconosce l'indirizzo da cui arrivano i file. Contatta l'assistenza",
  'TikTok cancelled the upload, please try again':
    'TikTok ha annullato il caricamento. Riprova',
  'Media size not supported by TikTok: images up to 1080px on the shorter side, videos at least 360px on both sides':
    'La dimensione non va bene per TikTok: immagini fino a 1080 px sul lato corto, video di almeno 360 px per lato',
  'Invalid request parameters, please check content format':
    'TikTok non ha accettato il contenuto. Controlla testo e file',
  'There is a problem with TikTok servers, please try again later':
    'TikTok ha un problema. Riprova più tardi',
  'TikTok API error, please try again':
    'TikTok ha risposto con un errore. Riprova',
  'Could not load the TikTok business account':
    "Non siamo riusciti a leggere l'account TikTok Business",
  'because your organization\'s Google Workspace session policy invalidated its access. Ask your Google Workspace admin to mark the OAuth app used by this channel as trusted and turn on "Exempt trusted apps" (https://support.google.com/a/answer/9368756) to prevent this from happening again':
    "le regole di Google Workspace della tua organizzazione hanno chiuso l'accesso. Per non farlo succedere di nuovo, chiedi all'amministratore di segnare come attendibile l'app usata da questo canale e di attivare \"Exempt trusted apps\" (https://support.google.com/a/answer/9368756)",
  'Could not refresh the TikTok access token':
    "Non siamo riusciti a rinnovare l'accesso a TikTok. Ricollega il canale",
  'TikTok did not return an authorization code, the authorization was not completed':
    'Il collegamento con TikTok non è stato completato',
  'Could not authenticate the TikTok business account':
    "Non siamo riusciti a entrare nell'account TikTok Business",
  'TikTok refused the post': 'TikTok ha rifiutato il post',
  'TikTok refused to publish your post':
    'TikTok ha rifiutato di pubblicare il post',
  'Missing required permissions, please re-authenticate with all scopes':
    'Mancano dei permessi. Ricollega il canale e accettali tutti',
  'Additional permissions required, please re-authenticate':
    'Servono altri permessi. Ricollega il canale',
  'In order to use the TikTok upload feature, you have to update your app to the latest version':
    "Per caricare su TikTok aggiorna l'app TikTok all'ultima versione",
  'TikTok limits pending posts to 5 within any 24-hour period. Please check your TikTok inbox in the TikTok mobile app and try again after 24 hours.':
    "TikTok accetta al massimo 5 post in attesa ogni 24 ore. Controlla le notifiche nell'app di TikTok e riprova dopo 24 ore.",
  'TikTok daily user limit reached, please re-connect your account':
    'Per oggi TikTok non accetta altri post da Brand Folio. Ricollega il canale',
  'App not approved for public posting, contact support':
    "L'app non può ancora pubblicare in pubblico su TikTok. Contatta l'assistenza",
  'You have to upload the picture/video to the media library when sending a URL':
    'Carica prima la foto o il video nella libreria',
  'Privacy level mismatch, please check privacy settings':
    'La visibilità scelta non va bene per questo account TikTok. Controllala nelle impostazioni del post',
  'Invalid file format or specifications not met':
    'Il file non va bene: controlla formato e dimensioni',
  'The media storage did not return the requested byte range, please try again':
    'Non siamo riusciti a leggere il file. Riprova',
  'Failed to upload the video to TikTok':
    'Il caricamento del video su TikTok non è riuscito',
  'Please re-authenticate your Tumblr account.':
    'Ricollega il tuo account Tumblr.',
  'Tumblr daily posting limit reached.':
    'Hai raggiunto il limite di post al giorno su Tumblr.',
  'Tumblr rejected the post content format.':
    'Tumblr non ha accettato il formato del post.',
  'Tumblr rejected the reblog parent post information.':
    'Tumblr non ha accettato il post da ripubblicare.',
  'Tumblr daily media upload limit reached.':
    'Hai raggiunto il limite di file al giorno su Tumblr.',
  'Tumblr rejected one of the uploaded media files.':
    'Tumblr non ha accettato uno dei file.',
  'Tumblr had a media upload error.':
    'Tumblr non è riuscito a caricare il file.',
  'Tumblr does not allow uploaded videos in reblog content.':
    'Tumblr non accetta video caricati nei post ripubblicati.',
  'Tumblr is still transcoding a video upload for this blog. Please try again later.':
    'Tumblr sta ancora elaborando un altro video di questo blog. Riprova più tardi.',
  'Tumblr daily video upload limit reached.':
    'Hai raggiunto il limite di video al giorno su Tumblr.',
  'Tumblr rejected the ask content or layout.':
    'Tumblr non ha accettato la domanda.',
  'Tumblr blog queue limit reached.': 'La coda del blog su Tumblr è piena.',
  'Tumblr had a video upload error.':
    'Tumblr non è riuscito a caricare il video.',
  'Tumblr API rate limit reached.':
    'Troppe richieste a Tumblr. Riprova più tardi.',
  'Tumblr posting via the API is temporarily unavailable.':
    'Per ora Tumblr non accetta post da altre app. Riprova più tardi.',
  'Tumblr did not return a valid post response':
    'Tumblr non ha confermato il post. Controlla il blog prima di riprovare',
  'Invalid token, please re-authenticate':
    "L'accesso non è più valido. Ricollega il canale",
  'Insufficient permissions, please re-authenticate with required scopes':
    'Mancano dei permessi. Ricollega il canale e accettali tutti',
  'Invalid request parameters': 'Il contenuto non è stato accettato',
  'Forum or experience not found': 'Il forum scelto non esiste',
  'The connect user has insufficient permissions to create posts':
    "L'utente collegato non può creare articoli su questo sito",
  'There is a problem posting, please edit your post and check character count and media attachments':
    'X non ha accettato il post. Controlla la lunghezza del testo e i file',
  'X is currently unavailable, please try again later':
    'X per ora non risponde. Riprova più tardi',
  'X rate limit reached, please try again later':
    'Troppe richieste a X. Riprova più tardi',
  'There can be maximum of one cashtag ($SYMBOL) per post':
    'Si può usare un solo simbolo come $AAPL per post',
  'There must be a maximum of 4 items per post': 'Al massimo 4 file per post',
  'X authentication has expired, please reconnect your account':
    "L'accesso a X è scaduto. Ricollega il canale",
  'You are not allowed to create a post with duplicate content':
    'X non accetta due post uguali. Cambia il testo',
  'Posting failed - capped reached. Please try again later':
    'Per ora X non accetta altri post da Brand Folio. Riprova più tardi',
  'Your X account has been suspended, please reconnect with another account':
    'Il tuo account X è sospeso. Collega un altro account',
  'You have already posted this post, please wait before posting again':
    'Hai già pubblicato questo post. Aspetta prima di ripeterlo',
  'X blocked your request': 'X ha bloccato la richiesta',
  'The Tweet contains a URL that is not allowed on X':
    'Il post contiene un link che X non accetta',
  'The video you are trying to post is longer than 2 minutes, which is not allowed for this account':
    'Il video dura più di 2 minuti: il tuo account X non lo permette',
  'The video you are trying to post is longer than 10 minutes, which is not allowed for this account':
    'Il video dura più di 10 minuti: il tuo account X non lo permette',
  'Your X account is temporarily locked, log in to x.com to unlock it and then try again':
    'Il tuo account X è bloccato per ora. Entra in x.com per sbloccarlo e riprova',
  'X does not allow crypto addresses in posts for the first 7 days after connecting the account':
    'X non accetta indirizzi di criptovalute nei primi 7 giorni dopo il collegamento',
  'X rejected the attached media, please re-upload the media and try again':
    'X non ha accettato i file. Caricali di nuovo e riprova',
  'Publishing articles on X requires an X Premium subscription':
    'Per pubblicare articoli su X serve X Premium',
  'One of the posts in this thread has no text or media, please add some text or remove it':
    'Uno dei post della serie è vuoto. Aggiungi un testo o toglilo',
  'X rejected the connected account, please reconnect your account':
    "X ha rifiutato l'account collegato. Ricollega il canale",
  'X may have already published this post, please check your account before posting again to avoid duplicates':
    'Il post potrebbe essere già uscito su X: controlla il tuo profilo prima di pubblicarlo di nuovo',
  'X could not create the article draft':
    "X non è riuscito a creare la bozza dell'articolo",
  'X created the article draft but could not publish it, check your drafts on X':
    "X ha creato la bozza dell'articolo ma non l'ha pubblicata. La trovi tra le bozze su X",
  'X took too long to process the media, please try again':
    'X ha impiegato troppo tempo a elaborare il file. Riprova',
  'X failed to process the uploaded video':
    'X non è riuscito a elaborare il video',
  'The maximum allowed is 500 characters in total.':
    'I tag possono avere al massimo 500 caratteri in tutto.',
  'We have uploaded your video but we could not set the title. Title is too long.':
    'Il video è stato caricato ma il titolo è troppo lungo.',
  'Your video description is invalid, it may contain disallowed characters such as < or >.':
    'La descrizione del video non va bene: forse contiene segni non ammessi, come < o >.',
  'The selected video category is invalid.':
    'La categoria scelta per il video non è valida.',
  'The scheduled publishing time is invalid.':
    "L'orario di pubblicazione non è valido.",
  'The recording details for the video are invalid.':
    'I dati della registrazione del video non sono validi.',
  'The video game rating is invalid.':
    'La classificazione del videogioco non è valida.',
  'The video file name is invalid.': 'Il nome del file video non è valido.',
  'We could not set the localized video details because no default language is set.':
    'Non siamo riusciti a scrivere i testi nelle altre lingue perché manca la lingua principale.',
  'Some of the video details are invalid, please review the title, description and tags.':
    'Qualche dato del video non va bene. Controlla titolo, descrizione e tag.',
  'The video file is missing or could not be read, please re-upload the video.':
    'Il file del video manca o non si legge. Caricalo di nuovo.',
  'We have uploaded your video but the thumbnail format is not supported, please use JPEG or PNG.':
    'Il video è stato caricato ma la copertina non va bene: usa JPEG o PNG.',
  'We have uploaded your video but the thumbnail image is too tall.':
    'Il video è stato caricato ma la copertina è troppo alta.',
  'We have uploaded your video but the thumbnail image is too wide.':
    'Il video è stato caricato ma la copertina è troppo larga.',
  "YouTube's daily upload quota is exhausted for today, please reschedule this post for a later time.":
    'YouTube per oggi non accetta altri caricamenti. Programma il post per un altro giorno.',
  'You are sending requests too quickly, please wait a little while and try again.':
    "Troppe richieste in poco tempo. Aspetta un po' e riprova.",
  'We have uploaded your video but we could not set the thumbnail. Thumbnail size is too large.':
    'Il video è stato caricato ma la copertina pesa troppo.',
  'You have reached your daily upload limit, please try again tomorrow.':
    'Hai raggiunto il limite di caricamenti al giorno. Riprova domani.',
  'You have to link your youtube account to your google account first.':
    'Questo account Google non ha un canale YouTube. Creane uno e riprova.',
  "Your video was uploaded to YouTube successfully, but we could not set the thumbnail: custom thumbnails require a phone-verified YouTube channel. Verify your channel at youtube.com/verify, and set this video's thumbnail manually in YouTube Studio.":
    'Il video è su YouTube, ma senza la copertina: per usarne una tua il canale va verificato con il telefono. Verificalo su youtube.com/verify, poi metti la copertina da YouTube Studio.',
  'Please re-authenticate your YouTube account':
    'Ricollega il tuo account YouTube',
  'Could not determine the video size for the YouTube upload':
    'Non siamo riusciti a leggere la dimensione del video',
  'Failed to check the video upload status':
    'Non siamo riusciti a controllare il caricamento del video',
  'Could not start the video upload, please try again':
    'Non siamo riusciti a iniziare il caricamento del video. Riprova',
  'The upload session expired before the video was uploaded, please post again':
    'Il caricamento del video è scaduto prima di finire. Pubblica di nuovo',
  'Failed to upload the video to YouTube':
    'Il caricamento del video su YouTube non è riuscito',
  'The video upload took too long, please try a smaller video':
    'Il caricamento del video ha impiegato troppo tempo. Prova con un video più leggero',
  'Should have at least one media': "Serve almeno un'immagine o un video",
  'Story should have at least one media':
    "Una storia ha bisogno di almeno un'immagine o un video",
  'Requires at least one media': "Serve almeno un'immagine o un video",
  'Requires one item': "Serve un'immagine",
  'You need one media': 'Serve un video, uno solo',
  'No video / images selected': 'Scegli un video o delle immagini',
  'Item must be a video': 'Il file deve essere un video',
  'Only pictures are supported when selecting multiple items':
    'Se scegli più file devono essere tutti immagini',
  'You can select up to 35 pictures': 'Puoi scegliere al massimo 35 immagini',
  'You can only upload one video per post.':
    'Puoi caricare un solo video per post.',
  'There can be maximum 4 pictures in a post.':
    'Puoi mettere al massimo 4 immagini in un post.',
  'Does not support mp4 files': 'I file mp4 non sono accettati',
  'Invalid image size. Requires 400x300 or 800x600 px images.':
    "La dimensione dell'immagine non va bene: serve 400x300 o 800x600 px.",
  'Can only accept images': 'Sono accettate solo immagini',
  'Google My Business posts can only have one image':
    'Un post su Google può avere una sola immagine',
  'Google My Business posts do not support video attachments':
    'I post su Google non accettano video',
  'Event posts require an event title': 'Un evento ha bisogno di un titolo',
  'Instagram carousel only supports up to 20 media attachments':
    'Un carosello di Instagram può avere al massimo 20 file',
  'Trial Reels can only have one video':
    'Un Reel di prova può avere un solo video',
  'Trial Reels must be a video': 'Un Reel di prova deve essere un video',
  'Instagram alt text can be up to 1000 characters':
    'Il testo alternativo su Instagram può avere al massimo 1000 caratteri',
  'Audio can only be added to Reels, not to Stories':
    "L'audio si può aggiungere ai Reel, non alle storie",
  'Audio can only be added to a single video Reel':
    "L'audio si può aggiungere solo se c'è un unico video",
  'Audio can only be added to a video Reel':
    "L'audio si può aggiungere solo a un Reel video",
  'You can set only one picture for a cover':
    'Puoi scegliere una sola immagine di copertina',
  'Carousel can only be created with 2 or more images and no videos.':
    'Un carosello ha bisogno di almeno 2 immagini e nessun video.',
  'Can have maximum 1 media when selecting a video.':
    'Con un video non si possono aggiungere altri file.',
  'Comments can only contain text.': 'I commenti possono contenere solo testo.',
  'You can only have up to 5 media items': 'Puoi mettere al massimo 5 file',
  'If posting a video you have to also include a cover image as second media':
    "Con un video aggiungi anche l'immagine di copertina, come secondo file",
  'If posting a video you can only have two media items':
    'Con un video puoi avere solo due file: il video e la copertina',
  'Requires all images to have the same width and height':
    'Le immagini devono avere tutte la stessa larghezza e altezza',
  'When posting a media post, you must attached exactly one media file.':
    'Per questo tipo di post serve un solo file.',
  'You must attach a thumbnail to your video post.':
    'Aggiungi una copertina al video.',
  'No video support for Slack, only images':
    'Slack accetta solo immagini, non video',
  'Tumblr supports up to 30 images in one post.':
    'Tumblr accetta al massimo 30 immagini per post.',
  'Tumblr supports one uploaded video in one post.':
    'Tumblr accetta un solo video per post.',
  'X articles only support images': 'Gli articoli su X accettano solo immagini',
  'A draft article cannot have thread replies, remove them or publish the article':
    "La bozza di un articolo non può avere altri post sotto. Toglili o pubblica l'articolo",
  'Invalid media': 'Il file non va bene',
  'Not enough scopes, when choosing a provider, please add all the scopes':
    'Mancano dei permessi. Collega di nuovo il canale e accettali tutti',
  'Invalid credentials':
    'I dati di accesso non sono giusti. Controllali e riprova',
  'Invalid API key':
    'Il canale non ha accettato i dati di accesso. Controllali e riprova',
  'Authentication failed': 'Il collegamento non è riuscito. Riprova',
  'This connection link expired or was already used, please connect the channel again':
    'Questo collegamento è scaduto o è già stato usato. Collega di nuovo il canale',
  'Please sign in with the account that started this connection, then connect the channel again':
    "Entra con l'account che ha iniziato il collegamento, poi collega di nuovo il canale",
  'We could not load the pages or accounts of this channel right now, please try connecting it again in a few minutes':
    'Non siamo riusciti a leggere le pagine o gli account di questo canale. Riprova a collegarlo tra qualche minuto',
  'Please refresh the channel that needs to be refreshed':
    'Hai usato un altro account. Riprova con quello di questo canale',
  'This account is already connected as another channel, please delete one of them first':
    'Questo account è già collegato come un altro canale. Prima togli uno dei due',
  'Page not found in your accounts':
    "Non abbiamo trovato questa Pagina nel tuo account. Riprova con l'account giusto e selezionala nella finestra di Facebook",
  'Your Facebook user has no permission to manage this page. Ask a page admin for full content access, then reconnect the channel':
    "Il tuo account Facebook non può gestire questa Pagina. Chiedi a chi la amministra l'accesso completo ai contenuti, poi ricollega il canale",
  'Channel not found':
    "Questo canale non è nell'account che hai scelto. Riprova con l'account giusto",
  'Location not found':
    "Questa sede non è nell'account Google che hai scelto. Riprova con l'account giusto",
  'Tumblr blog not found':
    "Questo blog non è nell'account Tumblr che hai scelto. Riprova con l'account giusto",
  'This Google account has no YouTube channel, please create one or connect the Google account that owns your channel':
    "Questo account Google non ha un canale YouTube. Creane uno o entra con l'account Google del tuo canale",
  'Invalid service URL: must be a public HTTPS address':
    "L'indirizzo del server non va bene: deve essere pubblico e iniziare con https",
  'Bluesky is temporarily refusing logins for this account, please try again later':
    'Per ora Bluesky non accetta accessi per questo account. Riprova più tardi',
  'Could not reach a Bluesky server at the Service URL':
    "Non c'è un server Bluesky all'indirizzo indicato",
  'No login request token received. Please try again.':
    'MeWe non ha risposto come previsto. Riprova.',
  'Failed to exchange token. Please try again.':
    'Il collegamento con MeWe non è riuscito. Riprova.',
  'Login request is still pending. Please approve on MeWe and try again.':
    'Devi ancora approvare la richiesta su MeWe. Fallo e riprova.',
  'No API token received. Please try again.':
    'MeWe non ha risposto come previsto. Riprova.',
  'Failed to fetch MeWe profile.':
    'Non siamo riusciti a leggere il profilo MeWe.',
  'MeWe authentication failed. Please try again.':
    'Il collegamento con MeWe non è riuscito. Riprova.',
  'Invalid cookie data':
    'La sessione di Skool non è valida. Entra di nuovo in Skool e riprova',
  'No chat found':
    'La chat non si trova. Controlla di aver aggiunto il bot e riprova',
  'Could not reach your WordPress site. Check the Domain URL and that the site is publicly accessible.':
    "Il tuo sito WordPress non risponde. Controlla l'indirizzo e che il sito sia pubblico.",
  'WordPress rejected the login. A security plugin or server setting may be blocking the REST API or stripping the Authorization header, or the username / Application Password is incorrect.':
    "WordPress ha rifiutato l'accesso. Controlla il nome utente e la password per le applicazioni. Se sono giusti, un plugin di sicurezza o il server blocca la REST API o l'intestazione Authorization.",
  'WordPress did not return a valid response. The REST API may be disabled or blocked by a security plugin.':
    'WordPress non ha risposto come previsto. Forse la REST API è spenta o bloccata da un plugin di sicurezza.',
  'This Brand Folio workspace reached the channel limit of its plan, it has to be upgraded before this channel can be added':
    'Questo spazio di Brand Folio ha raggiunto il numero di canali del suo piano. Chiedi a chi ti ha mandato il link di passare a un piano più grande',
};

// the ones with a part that changes
const italianPatterns: [RegExp, string][] = [
  [
    /^Media server did not honor the range request \(status (\d+)\)$/,
    'Non siamo riusciti a leggere il file (errore $1)',
  ],
  [
    /^Could not prepare the post for Bluesky, nothing was published: ([\s\S]*)$/,
    'Non siamo riusciti a preparare il post per Bluesky e non è uscito niente: $1',
  ],
  [
    /^Dribbble rejected the shot with status (\d+)$/,
    'Dribbble ha rifiutato lo shot (errore $1)',
  ],
  [
    /^Reddit rejected the post to r\/(\S+): ([\s\S]*)$/,
    'Reddit ha rifiutato il post in r/$1: $2',
  ],
  [
    /^Telegram rejected the post: ([\s\S]*)$/,
    'Telegram ha rifiutato il post: $1',
  ],
  [
    /^X failed to process the uploaded video: ([\s\S]*)$/,
    'X non è riuscito a elaborare il video: $1',
  ],
  [
    /^LinkedIn [^:]+ processing failed(: [\s\S]*)?$/,
    'LinkedIn non è riuscito a elaborare il file$1',
  ],
  [
    /^Image (\d+) is (\S+), TikTok allows a maximum of 1080px on the shorter side$/,
    "L'immagine $1 è $2: TikTok accetta al massimo 1080 px sul lato corto",
  ],
  [
    /^Please connect the same account \(@(.*)\) that needs to be refreshed$/,
    'Hai usato un altro account. Per ricollegare questo canale entra con @$1',
  ],
  [
    /^WordPress returned an unexpected error \(HTTP (\d+)\)\. Make sure the REST API is enabled and Application Passwords are available\.$/,
    'WordPress ha risposto con un errore ($1). Controlla che la REST API sia accesa e che si possano usare le password per le applicazioni.',
  ],
  [
    /^Missing required cookies: (.*)$/,
    'Manca una parte della sessione ($1). Entra di nuovo in Skool e riprova',
  ],
  [/^Authentication failed: ([\s\S]*)$/, 'Il collegamento non è riuscito: $1'],
];

// The titles and the messages of the notices. They are saved in English, the
// first group is always the identifier of the channel.
const italianNotices: [
  RegExp,
  (channel: string, ...parts: string[]) => string
][] = [
  [
    /^Your post has been published on (\S+)$/,
    (channel) => `Post uscito su ${channel}`,
  ],
  [
    /^Your post has been published on (\S+) at (.*)$/,
    (channel, url) => `Il post è uscito su ${channel}: ${url}`,
  ],
  [
    /^We couldn't post to (\S+) for (.*) because you need to reconnect it\. Please enable it and try again\.$/,
    (channel, account) =>
      `Il post non è uscito su ${channel} (${account}) perché il canale va ricollegato. Ricollegalo e riprova.`,
  ],
  [
    /^We couldn't post to (\S+) for (.*) because it's disabled\. Please enable it and try again\.$/,
    (channel, account) =>
      `Il post non è uscito su ${channel} (${account}) perché il canale è disattivato. Riattivalo e riprova.`,
  ],
  [
    /^We couldn't post to (\S+) for (.*)$/,
    (channel, account) => `Post non uscito su ${channel} (${account})`,
  ],
  [
    /^We couldn't confirm your post on (\S+)$/,
    (channel) => `Controlla se il post è uscito su ${channel}`,
  ],
  [
    /^Your post was sent to (\S+), but we couldn't confirm it was published\. Please check your (.*) account before posting again to avoid duplicates\.$/,
    (channel, account) =>
      `Abbiamo inviato il post a ${channel} ma non sappiamo se è uscito. Controlla l'account ${account} prima di pubblicarlo di nuovo, per non farlo uscire due volte.`,
  ],
  [
    /^Error posting on (\S+) for (.*)$/,
    (channel, account) => `Problema con un post su ${channel} (${account})`,
  ],
  [
    /^Error posting comments on (\S+) for (.*)$/,
    (channel, account) => `Problema con un commento su ${channel} (${account})`,
  ],
  [
    /^An error occurred while posting on ([^\s:]+)(?:: ([\s\S]*))?$/,
    (channel, reason) =>
      `C'è stato un problema con il post su ${channel}. ${providerText(
        reason || 'Unknown Error'
      )}`,
  ],
  [
    /^An error occurred while posting comments on ([^\s:]+)(?:: ([\s\S]*))?$/,
    (channel, reason) =>
      `C'è stato un problema con un commento su ${channel}. ${providerText(
        reason || 'Unknown Error'
      )}`,
  ],
  [
    /^Could not refresh your (\S+) channel$/,
    (channel) => `Ricollega il canale ${channel}`,
  ],
  [
    /^Could not refresh your (\S+) channel ([\s\S]*)\. Please go back to the system and connect it again (\S+)$/,
    (channel, reason, url) =>
      `Il canale ${channel} va ricollegato: ${url}${
        reason ? `. Motivo: ${providerText(reason)}` : ''
      }`,
  ],
];

// `unknown` replaces a sentence that has no translation
export const providerText = (text: string, unknown = text) => {
  if (!process.env.BRAND_HUB_MODULE) {
    return text;
  }

  if (italian[text]) {
    return italian[text];
  }

  const pattern = italianPatterns.find(([sentence]) => sentence.test(text));
  return pattern ? text.replace(pattern[0], pattern[1]) : unknown;
};

// The error of a post is a sentence of the workflow or the serialized failure
// of the activity, with the answer of the channel inside
export const readFailure = (
  error: string
): { type?: string; message?: string; activity?: string } => {
  try {
    const parsed = JSON.parse(error);
    const [type, message] = parsed?.cause?.failure?.message
      ? [parsed?.cause?.type, parsed?.cause?.failure?.message]
      : [
          parsed?.failure?.cause?.applicationFailureInfo?.type,
          parsed?.failure?.cause?.message,
        ];
    return { type, message, activity: parsed?.activityType };
  } catch (err) {
    return {};
  }
};

export const failureText = (error?: string | null) => {
  if (!error?.startsWith('{')) {
    return providerText(error || 'Unknown Error');
  }

  const { type, message, activity } = readFailure(error);
  if (type === 'bad_body') {
    return providerText(message || 'Unknown Error');
  }

  // the channel refused the access before publishing. When a comment or the
  // last check failed, or the activity timed out, the post may be live
  return providerText(
    type === 'refresh_token' &&
      ['postSocial', 'postSocialPending'].includes(activity || '')
      ? 'Refresh channel needed'
      : 'Could not confirm the post status'
  );
};

export const noticeText = (
  text: string,
  channelName: (identifier: string) => string
) => {
  if (!process.env.BRAND_HUB_MODULE) {
    return text;
  }

  const notice = italianNotices.find(([sentence]) => sentence.test(text));
  if (!notice) {
    return providerText(text);
  }

  const [, identifier, ...parts] = text.match(notice[0])!;
  return notice[1](channelName(identifier), ...parts);
};
