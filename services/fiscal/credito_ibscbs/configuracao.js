const bancoEmpresa = require('../../../utils/banco_empresa');
const cripto = require('../../marketplace/mercado_livre/cripto');
const b = require('../dfe/banco');
const filiais = require('../../../utils/filiais_usuario');
const { exigir, ErroCredito, PRI, PUB } = require('./estrutura');
const { soDigitos } = require('./leitura');

/*
 * Credencial da Receita por raiz de CNPJ (a apuração junta todos os estabelecimentos). ClientId e ClientSecret ficam
 * cifrados (AES-256-GCM) com a chave do servidor DFE_CHAVE_CRIPTOGRAFIA; a tela só recebe o final do ClientId.
 */

const ROTULOS_AMBIENTE = { PRODUCAO: 'Produção', PRODUCAO_RESTRITA: 'Produção restrita (testes da Receita)' };
const chaves = (env = process.env) => ({ MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.DFE_CHAVE_CRIPTOGRAFIA, MARKETPLACE_CHAVE_ANTERIOR: env.DFE_CHAVE_ANTERIOR });
const contexto = (base, campo) => `CBS_CREDENCIAL:${bancoEmpresa.prefixo()}:${base}:${campo}`;
const cifraDisponivel = (env) => { try { cripto.chaves(chaves(env)); return true; } catch (e) { return false; } };

/** Raízes de CNPJ das empresas liberadas (req) ou de todas (req nulo), com a configuração de cada uma. */
async function listar(req) {
	await exigir();
	const linhas = await b.consultar(`SELECT FILIAL, TRIM(NOME_REDUZ) NOME, TRIM(RAZAO_SOCIAL) RAZAO, CNPJ FROM ${PRI}.empresas WHERE 1 = 1${req ? await filiais.condicao(req, 'FILIAL') : ''} ORDER BY FILIAL`);
	const gravadas = await b.consultar(`SELECT C.*, TRIM(V.NOME) POR FROM ${PRI}.credito_ibscbs_configuracao C LEFT JOIN ${PUB}.cad_vend V ON V.CODIGO = C.CREDENCIAL_POR`);
	const bases = new Map();
	for (const l of linhas) {
		const base = soDigitos(l.CNPJ).slice(0, 8);
		if (base.length !== 8) continue;
		if (!bases.has(base)) bases.set(base, { base, nome: l.RAZAO || l.NOME, filiais: [], linha: gravadas.find((g) => g.CNPJ_BASE === base) || null });
		bases.get(base).filiais.push({ filial: Number(l.FILIAL), nome: l.NOME || '' });
	}
	return [...bases.values()];
}

async function ler(req, base) {
	const c = (await listar(req)).find((x) => x.base === String(base));
	if (!c) throw new ErroCredito(404, 'Empresa não encontrada (ou não liberada para você).');
	return c;
}

const iso = (v) => (v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ') : v || null);

function abrir(base, valor, campo) {
	try { return cripto.decifrar(valor, contexto(base, campo), chaves()); } catch (e) {
		throw new ErroCredito(422, 'A credencial gravada não pôde ser lida (a chave do servidor mudou). Grave a credencial de novo.');
	}
}

function paraTela(c) {
	const l = c.linha || {};
	let finalId = '';
	if (l.CLIENT_ID) { try { finalId = abrir(c.base, l.CLIENT_ID, 'ID').slice(-4); } catch (e) { finalId = ''; } }
	return {
		base: c.base, nome: c.nome, filiais: c.filiais, possui_credencial: !!(l.CLIENT_ID && l.CLIENT_SECRET), client_id_final: finalId, credencial_em: iso(l.CREDENCIAL_EM), credencial_por: l.POR || '',
		ambiente: l.AMBIENTE || 'PRODUCAO_RESTRITA', ambiente_rotulo: ROTULOS_AMBIENTE[l.AMBIENTE || 'PRODUCAO_RESTRITA'], agendado: l.AGENDADO === 'S',
	};
}

/** Credencial aberta, para o cliente da Receita. */
function credencial(c) {
	const l = c.linha;
	if (!l || !l.CLIENT_ID || !l.CLIENT_SECRET) throw new ErroCredito(422, 'Grave antes o ClientId e o ClientSecret da Receita, em Configurar.');
	return { id: abrir(c.base, l.CLIENT_ID, 'ID'), segredo: abrir(c.base, l.CLIENT_SECRET, 'SEGREDO'), ambiente: l.AMBIENTE, chave: `${bancoEmpresa.chave()}|${c.base}|${l.AMBIENTE}|${l.CLIENT_SECRET.slice(-24)}`, base: c.base };
}

/**
 * Grava { client_id, client_secret, ambiente, agendado }. Segredo vazio mantém o gravado. Devolve { antes, depois, credencialTrocada }.
 * aoGravar(t, { ambienteAntes, ambiente, credencialTrocada }): o que mais gravar na mesma transação (teste da credencial e
 * confirmação da produção, services/fiscal/credencial_cbs).
 */
async function gravar(req, base, dados, aoGravar = null) {
	const antes = await ler(req, base);
	const tela = paraTela(antes);
	const id = String(dados.client_id || '').trim();
	const segredo = String(dados.client_secret || '').trim();
	const ambiente = dados.ambiente === undefined ? tela.ambiente : dados.ambiente;
	const agendado = dados.agendado === undefined ? tela.agendado : dados.agendado === true || dados.agendado === 'S';
	const erros = [];
	if (!!id !== !!segredo) erros.push('Informe o ClientId e o ClientSecret juntos.');
	if (id.length > 300 || segredo.length > 500) erros.push('ClientId ou ClientSecret grande demais. Confira o que foi colado.');
	if (!ROTULOS_AMBIENTE[ambiente]) erros.push('Escolha o ambiente.');
	if (agendado && !tela.possui_credencial && !id) erros.push('Para ligar a busca diária, grave antes a credencial.');
	if (id && !cifraDisponivel()) erros.push('O servidor está sem a chave que protege a credencial (DFE_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.');
	if (erros.length) throw new ErroCredito(422, erros[0], { erros });
	await b.emTransacao(null, async (t) => {
		await b.executar(`INSERT IGNORE INTO ${PRI}.credito_ibscbs_configuracao (CNPJ_BASE) VALUES (:base)`, { base }, t);
		await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET AMBIENTE = :ambiente, AGENDADO = :agendado, ALTERADO_EM = NOW(), ALTERADO_POR = :u WHERE CNPJ_BASE = :base`,
			{ ambiente, agendado: agendado ? 'S' : 'N', u: Number(req.userId) || null, base }, t);
		if (id) {
			await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CLIENT_ID = :id, CLIENT_SECRET = :segredo, CREDENCIAL_EM = NOW(), CREDENCIAL_POR = :u WHERE CNPJ_BASE = :base`,
				{ id: cripto.cifrar(id, contexto(base, 'ID'), chaves()), segredo: cripto.cifrar(segredo, contexto(base, 'SEGREDO'), chaves()), u: Number(req.userId) || null, base }, t);
			// Credencial nova: a recusa anterior deixa de valer (painel da CBS)
			await require('../painel_cbs/credencial').limpar(base, t);
		}
		// Os dados da produção restrita são fictícios: na troca de ambiente, os créditos da CBS já recebidos saem
		if (tela.ambiente !== ambiente) {
			await limparCbs(base, t);
			// A credencial é a mesma dos débitos de CBS (services/fiscal/debito_cbs): o que veio do outro ambiente sai também
			if ((await require('../debito_cbs/estrutura').estrutura()).tabelas) await require('../debito_cbs/receita').limparAmbiente(base, t);
			// e os pagamentos de CBS (services/fiscal/pagamento_cbs): os DARFs que eles deixaram pagos voltam
			if (await require('../pagamento_cbs/estrutura').existe()) await require('../pagamento_cbs/receita').limparAmbiente(base, t);
		}
		if (aoGravar) await aoGravar(t, { ambienteAntes: tela.ambiente, ambiente, credencialTrocada: !!id });
	});
	return { antes: tela, depois: paraTela(await ler(req, base)), credencialTrocada: !!id };
}

async function limparCbs(base, t) {
	await b.executar(`DELETE O FROM ${PRI}.credito_ibscbs_oficial O JOIN ${PRI}.credito_ibscbs_documento D ON D.ID = O.DOCUMENTO_ID WHERE D.CNPJ_BASE = :base AND O.TRIBUTO = 'CBS'`, { base }, t);
	await b.executar(`DELETE D FROM ${PRI}.credito_ibscbs_documento D LEFT JOIN ${PRI}.credito_ibscbs_oficial O ON O.DOCUMENTO_ID = D.ID
		WHERE D.CNPJ_BASE = :base AND D.NOTA IS NULL AND O.ID IS NULL AND D.SEM_DIREITO_MANUAL = 'N'`, { base }, t);
	await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET COBRE_DE = NULL, COBRE_ATE = NULL, SITUACAO = IF(SITUACAO IN ('PENDENTE', 'EM_PROCESSAMENTO'), 'ERRO', SITUACAO),
		MENSAGEM = IFNULL(MENSAGEM, 'Descartada: o ambiente da Receita foi trocado.') WHERE CNPJ_BASE = :base AND TRIBUTO = 'CBS'`, { base }, t);
}

async function removerCredencial(req, base) {
	const antes = paraTela(await ler(req, base));
	await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CLIENT_ID = NULL, CLIENT_SECRET = NULL, CREDENCIAL_EM = NULL, CREDENCIAL_POR = NULL, AGENDADO = 'N', ALTERADO_EM = NOW(), ALTERADO_POR = :u
		WHERE CNPJ_BASE = :base`, { u: Number(req.userId) || null, base });
	await require('../painel_cbs/credencial').limpar(base);
	return { antes, depois: paraTela(await ler(req, base)) };
}

/** Uma solicitação por vez por raiz de CNPJ (vence sozinha em 2 minutos). */
async function travar(base) {
	return !!await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET SOLICITANDO_ATE = DATE_ADD(NOW(), INTERVAL 2 MINUTE) WHERE CNPJ_BASE = :base AND (SOLICITANDO_ATE IS NULL OR SOLICITANDO_ATE < NOW())`, { base });
}
const soltar = (base) => b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET SOLICITANDO_ATE = NULL WHERE CNPJ_BASE = :base`, { base });

module.exports = { listar, ler, paraTela, credencial, gravar, removerCredencial, travar, soltar, cifraDisponivel, ROTULOS_AMBIENTE, iso };
