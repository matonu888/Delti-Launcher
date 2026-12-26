/**
 * @author Luuxis — Delta interface adaptation
 * Luuxis License v1.0 (see LICENSE.md)
 */
import {config,database,logger,changePanel,appdata,setStatus,pkg,popup} from '../utils.js';
const {Launch}=require('minecraft-java-core');
const {ipcRenderer}=require('electron');
const fallback='assets/images/icon/icon.png';
function canLaunch(instance, auth) {
    return Boolean(instance && auth && !instance.locked && instance.url && instance.loader &&
        (!instance.whitelistActive || (Array.isArray(instance.whitelist) && instance.whitelist.includes(auth.name))));
}
function safeImage(img, source) {
    try { const u=new URL(source); img.src=u.protocol==='https:'?u.href:fallback; } catch { img.src=fallback; }
    img.onerror=()=>{img.onerror=null;img.src=fallback;};
}
// Do not disclose the name or artwork of private/whitelisted instances to Discord.
function updatePresence(mode, instance) {
    const selection = instance && !instance.private && !instance.locked && !instance.whitelistActive
        ? {name: instance.name, discordAsset: instance.discordAsset} : null;
    ipcRenderer.send('delta-discord-presence', mode, selection);
}
class Home {
    static id='home';
    async init(remoteConfig) {
        this.config=remoteConfig;
        this.db=new database();
        this.busy=false;
        document.querySelector('.settings-btn').addEventListener('click',()=>changePanel('settings'));
        document.querySelector('.refresh-catalog').addEventListener('click',()=>this.loadCatalog());
        document.querySelector('.play-btn').addEventListener('click',()=>this.startGame());
        document.addEventListener('delta-panel',e=>{if(e.detail==='home')this.loadCatalog();});
    }
    async loadCatalog() {
        if(this.busy || this.loading)return;
        this.loading=true;
        const status=document.querySelector('.catalog-state');
        status.textContent='Sincronizando...';
        document.querySelector('.play-btn').disabled=true;
        try {
            const cfg=await this.db.readData('configClient');
            this.auth=cfg.account_selected?await this.db.readData('accounts',cfg.account_selected):null;
            document.querySelector('.operator-name').textContent=this.auth?.name||'—';
            this.instances=await config.getInstanceList();
            this.instances=this.instances.filter(i=>i.locked || !i.whitelistActive || i.whitelist?.includes(this.auth?.name));
            const playable=this.instances.find(i=>i.name===cfg.instance_select && canLaunch(i,this.auth))||this.instances.find(i=>canLaunch(i,this.auth));
            const chosen=playable||this.instances[0];
            document.querySelector('.catalog-count').textContent=String(this.instances.length);
            this.renderTiles();
            if(chosen) await this.select(chosen);
            else {
                this.selected=null;
                updatePresence('menu', null);
                document.querySelector('.mission-name').textContent='Sin instancias disponibles';
                document.querySelector('.mission-state').textContent='NO DISPONIBLE';
            }
            status.textContent='Catálogo sincronizado';
        } catch(err) {
            this.selected=null;
            updatePresence('menu', null);
            status.textContent='No se pudo sincronizar';
            document.querySelector('.mission-description').textContent='Comprueba tu conexión y actualiza el catálogo.';
            console.error(err);
        } finally {this.loading=false;}
    }
    renderTiles() {
        const list=document.querySelector('.catalog');
        list.replaceChildren();
        for(const instance of this.instances) {
            const button=document.createElement('button');
            button.type='button';button.className='instance-tile'+(instance.locked?' locked':'');
            button.dataset.name=instance.name;
            const icon=document.createElement('img');icon.alt='';safeImage(icon,instance.icon);
            const text=document.createElement('span');
            const title=document.createElement('strong');title.textContent=instance.name;
            const meta=document.createElement('small');meta.textContent=instance.locked?'BLOQUEADA':(instance.loader?.minecraft_version||'Minecraft')+' · '+(instance.loader?.loader_type||'');
            text.append(title,meta);button.append(icon,text);list.append(button);
            button.addEventListener('click',()=>this.select(instance));
        }
    }
    async select(instance) {
        if(this.busy)return;
        this.selected=instance;
        const locked=!canLaunch(instance,this.auth);
        updatePresence('menu', locked ? null : instance);
        document.querySelectorAll('.instance-tile').forEach(btn=>{
            const selected=btn.dataset.name===instance.name;
            btn.classList.toggle('selected',selected);btn.setAttribute('aria-pressed',String(selected));
        });
        document.querySelector('.mission-card').classList.toggle('is-locked',locked);
        safeImage(document.querySelector('.mission-cover'),instance.cover);
        safeImage(document.querySelector('.mission-icon'),instance.icon);
        document.querySelector('.mission-name').textContent=instance.name;
        document.querySelector('.mission-meta').textContent=instance.locked?'PRÓXIMAMENTE':('MINECRAFT '+(instance.loader?.minecraft_version||'')+' / '+(instance.loader?.loader_type||''));
        document.querySelector('.mission-state').textContent=locked?'BLOQUEADA':'DISPONIBLE';
        document.querySelector('.mission-description').textContent=instance.description||'';
        const btn=document.querySelector('.play-btn');btn.disabled=locked;btn.textContent=locked?'ACCESO BLOQUEADO':'▶ JUGAR';
        document.querySelector('.status-server').hidden=locked;
        if(!locked) {
            const cfg=await this.db.readData('configClient');
            cfg.instance_select=instance.name;
            await this.db.updateData('configClient',cfg);
            if (this.selected===instance) {
                document.querySelector('.server-status-name').textContent=instance.status?.nameServer||'Servidor';
                document.querySelector('.server-status-text').textContent='Consultando...';
                setStatus(instance.status).catch(console.error);
            }
        }
    }
    async startGame() {
        if (this.busy || this.loading || !canLaunch(this.selected,this.auth)) return;
        this.busy = true;
        document.querySelector('.play-btn').disabled = true;
        try {
        let launch = new Launch()
        let configClient = await this.db.readData('configClient')
        let instance = await config.getInstanceList()
        let authenticator = await this.db.readData('accounts', configClient.account_selected)
        let options = instance.find(i => i.name === this.selected.name);
        if (!canLaunch(options, authenticator)) throw new Error("Instancia no disponible o acceso bloqueado.");
        updatePresence('loading', options);

        let playInstanceBTN = document.querySelector('.play-instance')
        let infoStartingBOX = document.querySelector('.info-starting-game')
        let infoStarting = document.querySelector(".info-starting-game-text")
        let progressBar = document.querySelector('.progress-bar')

        let opt = {
            url: options.url,
            authenticator: authenticator,
            timeout: 10000,
            path: `${await appdata()}/${process.platform == 'darwin' ? this.config.dataDirectory : `.${this.config.dataDirectory}`}`,
            instance: options.name,
            version: options.loader.minecraft_version,
            detached: configClient.launcher_config.closeLauncher == "close-all" ? false : true,
            downloadFileMultiple: configClient.launcher_config.download_multi,
            intelEnabledMac: configClient.launcher_config.intelEnabledMac,

            loader: {
                type: options.loader.loader_type,
                build: options.loader.loader_version,
                enable: options.loader.loader_type == 'none' ? false : true
            },

            verify: options.verify,

            ignored: [...options.ignored],

            java: {
                path: configClient.java_config.java_path,
            },

            JVM_ARGS:  options.jvm_args ? options.jvm_args : [],
            GAME_ARGS: options.game_args ? options.game_args : [],

            screen: {
                width: configClient.game_config.screen_size.width,
                height: configClient.game_config.screen_size.height
            },

            memory: {
                min: `${configClient.java_config.java_memory.min * 1024}M`,
                max: `${configClient.java_config.java_memory.max * 1024}M`
            }
        }



        playInstanceBTN.style.display = "none"
        infoStartingBOX.style.display = "block"
        progressBar.style.display = "";
        ipcRenderer.send('main-window-progress-load')

        launch.on('extract', extract => {
            ipcRenderer.send('main-window-progress-load')
            console.log(extract);
        });

        launch.on('progress', (progress, size) => {
            infoStarting.innerHTML = `Descargando ${((progress / size) * 100).toFixed(0)}%`
            ipcRenderer.send('main-window-progress', { progress, size })
            progressBar.value = progress;
            progressBar.max = size;
        });

        launch.on('check', (progress, size) => {
            infoStarting.innerHTML = `Verificando ${((progress / size) * 100).toFixed(0)}%`
            ipcRenderer.send('main-window-progress', { progress, size })
            progressBar.value = progress;
            progressBar.max = size;
        });

        launch.on('estimated', (time) => {
            let hours = Math.floor(time / 3600);
            let minutes = Math.floor((time - hours * 3600) / 60);
            let seconds = Math.floor(time - hours * 3600 - minutes * 60);
            console.log(`${hours}h ${minutes}m ${seconds}s`);
        })

        launch.on('speed', (speed) => {
            console.log(`${(speed / 1067008).toFixed(2)} Mb/s`)
        })

        launch.on('patch', patch => {
            console.log(patch);
            ipcRenderer.send('main-window-progress-load')
            infoStarting.innerHTML = `Aplicando parches...`
        });

        let presencePlaying = false;
        launch.on('data', (e) => {
            if (!presencePlaying) {
                presencePlaying = true;
                updatePresence('playing', options);
            }
            progressBar.style.display = "none"
            if (configClient.launcher_config.closeLauncher == 'close-launcher') {
                ipcRenderer.send("main-window-hide")
            };
            new logger('Minecraft', '#36b030');
            ipcRenderer.send('main-window-progress-load')
            infoStarting.innerHTML = `Iniciando Minecraft...`
            console.log(e);
        })

        launch.on('close', code => {
            updatePresence('menu', options);
            this.busy = false;
            document.querySelector('.play-btn').disabled = !canLaunch(this.selected, this.auth);
            if (configClient.launcher_config.closeLauncher == 'close-launcher') {
                ipcRenderer.send("main-window-show")
            };
            ipcRenderer.send('main-window-progress-reset')
            infoStartingBOX.style.display = "none"
            playInstanceBTN.style.display = "flex"
            infoStarting.innerHTML = `Verificando`
            new logger(pkg.name, '#7289da');
            console.log('Close');
        });

        launch.on('error', err => {
            updatePresence('menu', options);
            this.busy = false;
            document.querySelector('.play-btn').disabled = !canLaunch(this.selected, this.auth);
            let popupError = new popup()

            popupError.openPopup({
                title: 'Error',
                content: String(err?.error || err?.message || err),
                color: 'red',
                options: true
            })

            if (configClient.launcher_config.closeLauncher == 'close-launcher') {
                ipcRenderer.send("main-window-show")
            };
            ipcRenderer.send('main-window-progress-reset')
            infoStartingBOX.style.display = "none"
            playInstanceBTN.style.display = "flex"
            infoStarting.innerHTML = `Verificando`
            new logger(pkg.name, '#7289da');
            console.log(err);
        });
        await launch.Launch(opt);
        } catch (err) {
            updatePresence('menu', canLaunch(this.selected, this.auth) ? this.selected : null);
            this.busy = false;
            document.querySelector('.play-btn').disabled = !canLaunch(this.selected, this.auth);
            document.querySelector('.play-instance').style.display = 'flex';
            document.querySelector('.info-starting-game').style.display = 'none';
            ipcRenderer.send('main-window-progress-reset');
            new popup().openPopup({title:'Error',content:String(err?.message || err),options:true});
        }
    }

}
export {canLaunch};
export default Home;
