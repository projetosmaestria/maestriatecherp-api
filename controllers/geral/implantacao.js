const crypto = require('crypto');
const implantacao = require('../../services/implantacao');
const tokenApi = require('../../services/implantacao/token_api');

/*
 * Implantação de cliente novo (services/implantacao/): chamada pelo portal de chamados (app-chamados), não por usuário do
 * SAX Web. Não há empresa nem JWT (a base ainda não existe): quem chama prova com o segredo de serviço IMPLANTACAO_TOKEN,
 * enviado no header x-implantacao-token. Sem o segredo configurado, a rota responde 503 (desligada).
 *
 *   POST /implantacao        cria a base e cadastra a empresa e o supervisor; responde 202 com a tarefa (id)
 *   GET  /implantacao/:id    andamento da tarefa (etapas, avisos, resultado)
 *   POST /implantacao/token  token da API (parametro_api_sax, tudo liberado) para um cliente que já tem base
 *
 * Tentativas com segredo errado são contadas por IP: 10 em 15 minutos bloqueiam o IP por 15 minutos (429).
 */

const JANELA_MS = 15 * 60 * 1000;
const MAX_ERROS = 10;
const erros = new Map();

const resumo = (texto) => crypto.createHash('sha256').update(String(texto || '')).digest();

function bloqueado(ip) {
	const e = erros.get(ip);
	if (!e) return false;
	if (Date.now() - e.desde > JANELA_MS) { erros.delete(ip); return false; }
	return e.n >= MAX_ERROS;
}

function registrarErro(ip) {
	const e = erros.get(ip);
	if (!e || Date.now() - e.desde > JANELA_MS) erros.set(ip, { n: 1, desde: Date.now() });
	else e.n += 1;
}

/** Confere o segredo de serviço; responde e devolve false se não valer. */
function autorizar(req, res) {
	const segredo = process.env.IMPLANTACAO_TOKEN;
	if (!segredo) {
		res.status(503).json({ message: 'A implantação de clientes não está habilitada nesta API (IMPLANTACAO_TOKEN).' });
		return false;
	}
	const ip = req.ip || (req.connection && req.connection.remoteAddress) || '';
	if (bloqueado(ip)) {
		res.status(429).json({ message: 'Muitas tentativas com segredo inválido. Tente novamente mais tarde.' });
		return false;
	}
	const enviado = req.headers['x-implantacao-token'];
	if (!enviado || typeof enviado !== 'string' || !crypto.timingSafeEqual(resumo(enviado), resumo(segredo))) {
		registrarErro(ip);
		res.status(401).json({ message: 'Segredo de implantação inválido.' });
		return false;
	}
	return true;
}

function responderErro(res, erro) {
	if (erro.status) {
		const corpo = { message: erro.message };
		if (erro.erros) corpo.erros = erro.erros;
		return res.status(erro.status).json(corpo);
	}
	console.error('[Implantação] Erro inesperado:', erro);
	return res.status(500).json({ message: 'Não foi possível iniciar a implantação.' });
}

module.exports.iniciar = async function (req, res) {
	if (!autorizar(req, res)) return;
	try {
		const tarefa = await implantacao.iniciar(req.body);
		// Sem a senha nem o corpo: só o prefixo e o CNPJ
		console.log(`[Implantação] iniciada: prefixo ${tarefa.prefixo}, CNPJ ${tarefa.cnpj}, tarefa ${tarefa.id}`);
		res.status(202).json(tarefa);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.situacao = function (req, res) {
	if (!autorizar(req, res)) return;
	const tarefa = implantacao.situacao(req.params.id);
	if (!tarefa) return res.status(404).json({ message: 'Implantação não encontrada (o andamento é guardado por 12 horas).' });
	// Exceção ao filtro de credenciais (utils/credenciais.js, aplicado em res.json): o portal guarda o token_api do resultado como
	// o token da habilitação do cliente. Só chega aqui quem provou o segredo de serviço (autorizar); o andamento sai da memória em 12 horas.
	return res.type('json').send(JSON.stringify(tarefa));
};

module.exports.token = async function (req, res) {
	if (!autorizar(req, res)) return;
	try {
		const r = await tokenApi.gerar(req.body);
		// Sem o token no log: só o prefixo e o servidor
		console.log(`[Implantação] token da API gerado: prefixo ${r.prefixo}, servidor ${r.ip}`);
		// Exceção ao filtro de credenciais (como no GET /:id): o portal grava o token na habilitação do cliente; só chega aqui quem
		// provou o segredo de serviço.
		return res.status(201).type('json').send(JSON.stringify(r));
	} catch (erro) {
		if (erro.status) {
			const corpo = { message: erro.message };
			if (erro.erros) corpo.erros = erro.erros;
			// O portal separa o prefixo que não está no IP informado de uma API (servidor próprio) que ainda não tem esta rota
			if (erro.codigo) corpo.codigo = erro.codigo;
			return res.status(erro.status).json(corpo);
		}
		console.error('[Implantação] Erro ao gerar o token da API:', erro);
		return res.status(500).json({ message: 'Não foi possível gerar o token da API.' });
	}
};

module.exports._teste = { limpar: () => erros.clear() };
