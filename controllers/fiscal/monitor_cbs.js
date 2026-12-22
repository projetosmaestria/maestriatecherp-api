const { monitor, acesso, exportacao } = require('../../services/fiscal/monitor_cbs');

/*
 * Monitor interno da CBS (docs/fiscal/monitor_cbs.md): botão na tela do Acesso restrito, antes de entrar numa empresa
 * (sem o JWT de empresa), como o Atualizar banco.
 *
 *   POST /monitor_cbs/entrar              { email, senha } do Acesso restrito → { chave } (12 h); cada entrada fica no log
 *   GET  /monitor_cbs                     header x-chave-monitor; ?atualizar=1 ignora o cache; ?texto=, ?situacao= e ?contratada=N
 *   GET  /monitor_cbs/exportar/:formato   xlsx ou csv (header x-chave-monitor ou ?chave=), com os mesmos filtros
 */

const lerChave = (req) => acesso.lerChave(req.headers['x-chave-monitor'] || (req.query && req.query.chave));
const SEM_CHAVE = 'Acesso vencido: entre de novo pelo Acesso restrito para abrir o Monitor da CBS.';

/** E-mail e lista de empresas de quem pede, ou responde 401 e devolve null. */
function quem(req, res) {
	const email = lerChave(req);
	const empresas = email ? acesso.empresasDe(email) : null;
	if (!email || !empresas) {
		res.status(401).json({ codigo: 'chave_invalida', message: SEM_CHAVE });
		return null;
	}
	return { email, empresas };
}

function erro(res, e, contexto) {
	if (e && e.status) return res.status(e.status).json({ message: e.message });
	console.error(`[Monitor CBS] ${contexto}:`, e);
	return res.status(500).json({ message: 'Não foi possível montar o Monitor da CBS agora. Tente novamente.' });
}

const filtros = (q = {}) => ({ texto: String(q.texto || '').slice(0, 100), situacao: String(q.situacao || '').slice(0, 200), contratada: String(q.contratada || '').slice(0, 1) });
const sim = (v) => ['1', 'S', 'true'].includes(String(v || ''));

module.exports.entrar = async function (req, res) {
	try {
		const b = req.body || {};
		const r = await acesso.entrar(b.email, b.senha, { ip: req.ip });
		console.log(`[Monitor CBS] Entrada de ${String(b.email || '').trim()}: ${r.demo ? 'demonstração (empresa do banco demo)' : `${r.empresas} empresa(s) na lista do Acesso restrito`}`);
		res.json({ chave: r.chave });
	} catch (e) {
		erro(res, e, 'Entrar');
	}
};

module.exports.index = async function (req, res) {
	const q = quem(req, res);
	if (!q) return;
	try {
		res.json(await monitor.montar(q.empresas, { atualizar: sim(req.query.atualizar), ...filtros(req.query) }));
	} catch (e) {
		erro(res, e, 'Montar');
	}
};

module.exports.exportar = async function (req, res) {
	const formato = String(req.params.formato || '').toLowerCase();
	if (!exportacao.FORMATOS[formato]) return res.status(422).json({ message: 'Formato inválido: use xlsx ou csv.' });
	const q = quem(req, res);
	if (!q) return;
	try {
		const m = await monitor.montar(q.empresas, { esperarMs: Infinity, ...filtros(req.query) });
		const arq = exportacao.gerar(m.empresas, formato, { hoje: String(m.gerado_em || '').slice(0, 10) || undefined });
		res.set('Content-Type', arq.tipo);
		res.set('Content-Disposition', `attachment; filename="${arq.nome}"`);
		res.send(arq.conteudo);
	} catch (e) {
		erro(res, e, 'Exportar');
	}
};
