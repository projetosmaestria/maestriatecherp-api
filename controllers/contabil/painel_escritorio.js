const acesso = require('../../services/contabil/painel_escritorio/acesso');
const painel = require('../../services/contabil/painel_escritorio/painel');

/*
 * Contábil e Escrita > Painel do escritório: só a parte HTTP. Regras em services/contabil/painel_escritorio. Sem o JWT de empresa:
 * a chave vale para os clientes da conta Xkey que entrou, e cada leitura confere o acesso de contador no banco do cliente.
 */

const MSG_CHAVE = 'O acesso ao painel venceu. Entre de novo.';

function erro(res, e, onde) {
	if (e && e.status) return res.status(e.status).json({ message: e.message, ...(e.restrito ? { restrito: true } : {}) });
	console.error(`Painel do escritório: ${onde}:`, e && e.message ? e.message : e);
	return res.status(500).json({ message: 'Não foi possível carregar o painel do escritório agora. Tente novamente.' });
}

module.exports.entrar = async (req, res) => {
	try {
		const c = req.body || {};
		const { usuario, ...r } = await acesso.entrar({ email: c.email, senha: c.senha, remoto: c.remoto === true, cnpjs: c.cnpjs });
		console.log(`[Painel do escritório] Entrada do usuário ${usuario} da MaestriaTech${c.remoto === true ? ' (pela API central)' : ''}: ${r.empresas} empresa(s) na lista`);
		res.json(r);
	} catch (e) { erro(res, e, 'erro ao entrar'); }
};

module.exports.index = async (req, res) => {
	const sessao = acesso.sessaoDa(req.headers['x-chave-painel']);
	if (!sessao) return res.status(401).json({ codigo: 'chave_invalida', message: MSG_CHAVE });
	try {
		const q = req.query || {};
		const segundos = q.esperar === undefined ? 25 : Math.min(25, Math.max(0, Number(q.esperar) || 0));
		res.json(await painel.montar(sessao, {
			mes: String(q.mes || ''), atualizar: ['1', 'S'].includes(String(q.atualizar || '')), esperarMs: segundos * 1000, texto: String(q.texto || '').slice(0, 100), filtro: String(q.filtro || '').slice(0, 20),
		}));
	} catch (e) { erro(res, e, 'erro ao montar'); }
};
