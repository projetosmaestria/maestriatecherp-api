const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const publico = require('../../databases/sq_publico');
const xlog = require('../../databases/sq_xlog');
const bancoEmpresa = require('../../utils/banco_empresa');
const conexoes = require('../../mcp/conexoes');
const { ASSISTENTES } = require('../../mcp/clientes');
const acesso = require('../../mcp/acesso');
const enderecos = require('../../mcp/enderecos');
const { consultar: consultarApi } = require('../../mcp/cliente_api');
const f = require('../../controllers/parametro/assistentes_filtros');

/*
 * "Configurar IA" (Cadastros > Colaboradores > Mais ações e Assistentes conectados): o que o colaborador precisa para
 * conectar o assistente dele e o teste da conexão, passo a passo. Só lê; quem conecta é o próprio colaborador, na tela de
 * autorização (docs/mcp/decisoes.md).
 */
const OPCOES = ['CLAUDE', 'CHATGPT'];
const PRAZO_ENDERECO_MS = 10000;

const consultar = (sql, replacements, banco = principal) => banco.query(sql, { replacements, type: QueryTypes.SELECT });
const data = (coluna) => `DATE_FORMAT(${coluna}, '%d/%m/%Y %H:%i')`;

/** Colaborador do cadastro, ou null. */
async function colaborador(codigo) {
	const [c] = await consultar("SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM cad_vend WHERE CODIGO = :codigo", { codigo }, publico);
	return c ? { codigo: Number(c.codigo), nome: c.nome || `Colaborador ${c.codigo}` } : null;
}

/** A conexão do colaborador com o assistente: a ativa ou, sem ela, a última. */
async function ultimaConexao(codigo, assistente) {
	const [c] = await consultar(`SELECT c.ID id, ${f.SITUACAO} situacao, ${data('c.DATA_AUTORIZACAO')} desde, ${data('c.VALIDADE')} validade FROM assistente_conexao c
		WHERE c.COLABORADOR_ID = :codigo AND c.ASSISTENTE = :assistente AND c.SITUACAO <> 'AGUARDANDO' ORDER BY ${f.SITUACAO} = 'ATIVA' DESC, c.ID DESC LIMIT 1`, { codigo, assistente, ...conexoes.prazo() });
	return c || null;
}

async function configuracao(codigo) {
	const assistentes = [];
	for (const chave of OPCOES) {
		const c = await ultimaConexao(codigo, chave);
		assistentes.push({ chave, nome: ASSISTENTES[chave].nome, empresa: ASSISTENTES[chave].empresa, conectado: !!c && c.situacao === 'ATIVA' });
	}
	return { endereco: enderecos.ligado() ? enderecos.recurso() : null, assistentes };
}

/** O endereço público responde como o assistente espera (401 com o caminho da autorização)? null = sim, ou o motivo. */
async function falhaDoEndereco() {
	const endereco = enderecos.recurso();
	try {
		const r = await fetch(endereco, {
			method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), redirect: 'manual', signal: AbortSignal.timeout(PRAZO_ENDERECO_MS),
		});
		if (r.status === 401 && /resource_metadata=/.test(r.headers.get('www-authenticate') || '')) return null;
		return `${endereco} respondeu de forma inesperada (HTTP ${r.status}). Avise o suporte: o caminho /mcp precisa chegar à API.`;
	} catch (e) {
		return `Não foi possível abrir ${endereco}. Avise o suporte: o endereço precisa estar acessível pela internet.`;
	}
}

const item = (chave, titulo, situacao, texto) => ({ chave, titulo, situacao, texto });

/**
 * Confere cada etapa, na ordem em que são feitas. Situação: OK, FALHA (corrigir) ou PENDENTE (falta fazer).
 * central = empresa com servidor próprio: o endereço é o da API central, que a tela confere (POST /mcp/central/situacao).
 */
async function testar({ codigo, assistente, ip, central = false, tokenApi }) {
	const nome = ASSISTENTES[assistente].nome;
	const itens = [];
	const anotar = (...x) => itens.push(item(...x));
	let falha = null;
	if (!central) {
		falha = enderecos.ligado() ? await falhaDoEndereco() : 'Os assistentes de IA ainda não foram ligados neste servidor. Fale com o suporte da MaestriaTech.';
		anotar('servidor', 'Servidor do MaestriaTech', falha ? 'FALHA' : 'OK', falha || 'Ligado e acessível pela internet.');
	}

	const empresa = await conexoes.permitido();
	anotar('empresa', 'Empresa', empresa ? 'OK' : 'FALHA', empresa ? 'Permite assistentes de IA.' : conexoes.MSG.DESLIGADO);

	const impedimento = await conexoes.impedimento(codigo);
	if (impedimento === conexoes.MSG.DESLIGADO) anotar('colaborador', 'Colaborador', 'PENDENTE', 'Será conferido depois que a empresa permitir.');
	else anotar('colaborador', 'Colaborador', impedimento ? 'FALHA' : 'OK', impedimento || 'Ativo e com a permissão de conectar.');

	const c = await ultimaConexao(codigo, assistente);
	const ativa = !!c && c.situacao === 'ATIVA';
	if (ativa) anotar('conexao', `Conexão com o ${nome}`, 'OK', `Autorizada em ${c.desde}. Vale até ${c.validade}.`);
	else anotar('conexao', `Conexão com o ${nome}`, 'PENDENTE', c ? `A última conexão foi ${c.situacao === 'VENCIDA' ? 'vencida' : 'cancelada'}. Siga os passos para conectar de novo.` : 'Ainda não conectado. Siga os passos e teste de novo.');

	// Consulta de teste com o acesso do colaborador, pelo mesmo caminho do assistente. O conteúdo não é devolvido
	if (!ativa || impedimento || falha) {
		anotar('consulta', 'Consulta de teste', 'PENDENTE', 'Será feita quando os itens acima estiverem certos.');
	} else {
		try {
			const atual = bancoEmpresa.multiEmpresa() ? bancoEmpresa.atual() : null;
			await consultarApi({ codigo, ip, conexao: c.id, tokenApi, ...(atual ? { empresa: { cnpj: atual.cnpj, prefixo: atual.prefixo, ip: atual.ip } } : {}) }, '/notificacao', { limit: 1 });
			anotar('consulta', 'Consulta de teste', 'OK', 'O MaestriaTech respondeu com o acesso do colaborador.');
		} catch (e) {
			anotar('consulta', 'Consulta de teste', 'FALHA', e instanceof acesso.ErroConexao || e.status ? e.message : 'O MaestriaTech não conseguiu responder agora. Tente de novo em instantes.');
		}
	}

	const [u] = c ? await consultar(`SELECT ${data('DATA_HORA')} quando, FERRAMENTA ferramenta, RESULTADO resultado FROM log_assistente WHERE CONEXAO_ID = :id ORDER BY ID DESC LIMIT 1`, { id: c.id }, xlog) : [];
	const pergunta = `Faça a pergunta de teste no ${nome} e clique em testar de novo.`;
	if (!ativa || !u) anotar('uso', `Pergunta feita no ${nome}`, 'PENDENTE', pergunta);
	else {
		const texto = `Última consulta em ${u.quando}: ${f.nomeDaFerramenta(u.ferramenta)}`;
		if (u.resultado === 'SUCESSO') anotar('uso', `Pergunta feita no ${nome}`, 'OK', `${texto}.`);
		else anotar('uso', `Pergunta feita no ${nome}`, 'FALHA', `${texto}, ${u.resultado === 'RECUSADA' ? 'recusada. O colaborador pode não ter a permissão desse assunto' : 'com erro'}. Veja em Assistentes conectados.`);
	}
	return { itens, pronto: itens.every((i) => i.situacao === 'OK') };
}

module.exports = { OPCOES, colaborador, configuracao, testar };
