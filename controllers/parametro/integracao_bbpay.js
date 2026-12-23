const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const campoTipo = require('../../utils/bbpay_campo');
const carta = require('../../services/financeiro/cobranca/carta');
const cofre = require('../../services/financeiro/cobranca_bancaria/cofre');
const certificadoPem = require('../../services/financeiro/cobranca_bancaria/certificado_pem');
const { bbpay, ErroLink } = require('../../services/financeiro/link_pagamento');

/*
 * Parâmetros e Configurações > Integrações > BB Pay (SAX desktop: menu "Recebimentos > BBpay" da tela Empresas,
 * uFrmParametroIntegracaoBBpay.pas; tabela principal.integracao_bbpay).
 *
 *   GET  /empresa/:id/integracao_bbpay           configuração (credenciais e certificado nunca voltam)
 *   PUT  /empresa/:id/integracao_bbpay           grava (credencial vazia e certificado não enviado mantêm os atuais)
 *   POST /empresa/:id/integracao_bbpay/testar    pede um token ao banco, sem criar nada
 *   GET  /bbpay/ativa                            { ativa } — para o cartão do tipo de recebimento
 *
 * O certificado enviado aqui fica cifrado em colunas próprias (script_bbpay.sql). O desktop continua lendo os arquivos do
 * computador pelos caminhos gravados em CERTIFICADO_CRT e CERTIFICADO_KEY, que não mudam; URLs, credenciais e escopos são
 * os mesmos campos dos dois sistemas. O token em cache do desktop (TOKEN e VALIDADE) também fica como está.
 *
 * Permissões: 1014 (.01 consultar, .03 alterar, .06 testar) ou, na transição, 315 (.01 / .03), como as outras integrações.
 */

const PERMISSOES = { consultar: ['1014.01', '315.01'], alterar: ['1014.03', '315.03'], testar: ['1014.06', '315.03'] };
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)', testar: 'Testar conexão (1014.06)' };
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const SEM_COLUNAS = 'O banco de dados desta empresa ainda não tem as colunas do BB Pay (atualização 4.4.9.4 do MaestriaTech).';

const PRI = () => bancoEmpresa.banco('principal');
const FIN = () => bancoEmpresa.banco('financeiro');
const texto = (v) => String(v ?? '').trim();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Credenciais: [campo da tela, coluna, rótulo, preposição + nome para as mensagens]
const SEGREDOS = [['app_key', 'APPKEY', 'App Key', 'a App Key'], ['client_id', 'CLIENTID', 'Client ID', 'o Client ID'], ['client_secret', 'CLIENTSECRET', 'Client Secret', 'o Client Secret']];
const URLS = [['url_token', 'URL do token'], ['url', 'URL da API']];

const LOG = {
	tabela: 'integracao_bbpay', entidade: 'Integração BB Pay',
	rotulos: {
		ativo: 'Integração ativa', url_token: 'URL do token', url: 'URL da API', app_key: 'App Key', client_id: 'Client ID', client_secret: 'Client Secret', escopos: 'Escopos',
		certificado: 'Certificado', carta: 'Carta de cobrança do WhatsApp',
	},
};

async function temPermissao(req, tipo) {
	for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
	return false;
}

const semPermissao = (res, acao, tipo) => res.status(403).json({
	message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${FUNCOES[tipo]}</small>`,
});

async function empresaExiste(id, req) {
	if (!/^\d+$/.test(String(id)) || !(await filiais.liberada(req, Number(id)))) return false;
	return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

const dia = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null);

/** Dados da tela, sem credenciais. `p` = bbpay.parametros(empresa). */
async function paraTela(empresa, p) {
	const c = p || {};
	const saida = {
		empresa_id: Number(empresa), configurado: !!p, ativo: c.ativo === 'S' ? 'S' : 'N', url_token: c.url_token || '', url: c.url || '', escopos: c.escopos || [],
		app_key_configurada: !!c.app_key, client_id_configurado: !!c.client_id, segredo_configurado: !!c.client_secret, carta: null,
		certificado: c.certificado_cifrado && c.chave_cifrada ? { titular: c.titular, documento: c.documento, validade: dia(c.validade), vencido: !!c.validade && c.validade < new Date() } : null,
	};
	if (c.carta) {
		const m = await carta.modelo(c.carta).catch(() => null);
		saida.carta = { codigo: c.carta, nome: m ? m.descricao : null };
	}
	return saida;
}

const CONFIGURADO = { app_key: 'app_key_configurada', client_id: 'client_id_configurado', client_secret: 'segredo_configurado' };
const configurado = (t, campo) => t[CONFIGURADO[campo]];

/** Cartas de WhatsApp ativas da empresa, dizendo se o texto traz o link (»G0). */
async function cartasDaEmpresa(empresa) {
	const saida = [];
	for (const m of (await carta.modelos(Number(empresa))).filter((x) => x.whatsapp && !x.vazio)) {
		const completo = await carta.modelo(m.id);
		const conteudo = completo.modelo_aprovado ? completo.variaveis.map((v) => v.valor).join(' ') : completo.texto;
		saida.push({ codigo: m.id, nome: m.descricao, formato: m.formato_nome, modelo_aprovado: m.modelo_aprovado, tem_link: /»G0/.test(String(conteudo)) });
	}
	return saida;
}

function paraLog(t, marcas = {}) {
	const cert = t.certificado;
	return {
		ativo: t.ativo, url_token: t.url_token, url: t.url, escopos: t.escopos.join(', '), carta: t.carta ? `${t.carta.codigo}${t.carta.nome ? ` - ${t.carta.nome}` : ''}` : '',
		certificado: cert ? `${cert.titular || cert.documento || 'enviado'}${cert.validade ? `, vale até ${cert.validade.split('-').reverse().join('/')}` : ''}` : '',
		...Object.fromEntries(SEGREDOS.map(([campo]) => [campo, marcas[campo] || (configurado(t, campo) ? 'configurado' : '')])),
	};
}

module.exports.obter = async function (req, res) {
	try {
		if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com o BB Pay', 'consultar');
		if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
		const [dados, cartas, tipos, estrutura] = await Promise.all([
			bbpay.parametros(req.params.id).then((p) => paraTela(req.params.id, p)), cartasDaEmpresa(req.params.id),
			consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${FIN()}.tip_rece WHERE BBPAY = 'S' AND IFNULL(ATIVO, 'S') <> 'N' AND FILIAL = :f ORDER BY NOME`, { f: Number(req.params.id) }).catch(() => []),
			bbpay.temEstrutura(),
		]);
		res.json({ ...dados, cartas, tipos_do_link: tipos, escopos_disponiveis: bbpay.ESCOPOS, escopos_obrigatorios: bbpay.ESCOPOS_OBRIGATORIOS, aviso: estrutura ? '' : SEM_COLUNAS });
	} catch (erro) {
		console.error('Erro em integracao_bbpay.obter:', erro);
		res.status(500).json({ message: 'Erro ao consultar a integração com o BB Pay.' });
	}
};

function conferirUrl(valor, rotulo) {
	let url = null;
	try { url = new URL(valor); } catch (e) { url = null; }
	if (!url || !/^https?:$/.test(url.protocol) || /\s/.test(valor)) return `${rotulo} inválida (use o endereço completo, começando com https://)`;
	if (url.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) return `${rotulo}: precisa começar com https:// (as credenciais passam por ela)`;
	if (valor.length > 500) return `${rotulo}: aceita no máximo 500 caracteres`;
	return '';
}

/** Confere o corpo: { dados, segredos, certificado, problemas }. Campo que não veio mantém o valor atual. */
async function montarDados(corpo, atual, empresa) {
	const c = corpo || {};
	const problemas = [];
	const dados = { ativo: (c.ativo === undefined ? atual.ativo : texto(c.ativo)) === 'S' ? 'S' : 'N' };
	for (const [campo, rotulo] of URLS) {
		dados[campo] = (c[campo] === undefined ? atual[campo] : texto(c[campo])).replace(/\/+$/, '');
		const problema = dados[campo] ? conferirUrl(dados[campo], rotulo) : '';
		if (problema) problemas.push(problema);
	}
	const segredos = {};
	for (const [campo, , rotulo] of SEGREDOS) {
		const v = texto(c[campo]);
		if (v.length > 2000) problemas.push(`${rotulo}: aceita no máximo 2.000 caracteres`);
		else if (v) segredos[campo] = v;
	}
	dados.escopos = c.escopos === undefined ? atual.escopos : [...new Set((Array.isArray(c.escopos) ? c.escopos : String(c.escopos || '').split(/[\s,;]+/)).map(texto).filter(Boolean))];
	const estranhos = dados.escopos.filter((e) => !bbpay.ESCOPOS.includes(e) && !atual.escopos.includes(e));
	if (estranhos.length) problemas.push(`Escopos: ${estranhos.map((e) => e.slice(0, 60)).join(', ')} não existe no BB Pay`);
	dados.carta = c.carta === undefined ? (atual.carta ? atual.carta.codigo : 0) : Number(texto(c.carta) || 0);
	if (!Number.isInteger(dados.carta) || dados.carta < 0) problemas.push('Carta de cobrança: código inválido');
	else if (dados.carta && !(atual.carta && atual.carta.codigo === dados.carta)) {
		const m = await carta.modelo(dados.carta);
		if (!m || m.filial !== Number(empresa)) problemas.push(`Carta de cobrança: modelo ${dados.carta} não encontrado nesta empresa`);
		else if (!carta.FORMATOS_WHATSAPP.includes(m.formato)) problemas.push('Carta de cobrança: escolha um modelo de WhatsApp');
	}
	let certificado = null;
	const [crt, key] = [texto(c.certificado_crt), texto(c.certificado_key)];
	if (crt || key) {
		if (!crt || !key) problemas.push('Certificado: envie os dois arquivos juntos, o .crt e o .key');
		else {
			try { certificado = certificadoPem.abrir(crt, key); } catch (e) { problemas.push(`Certificado: ${String(e.message).replace(/\.+$/, '')}`); }
		}
		if (certificado && !cofre.disponivel()) problemas.push(cofre.SEM_CHAVE);
	}
	if (dados.ativo === 'S') {
		if (!dados.url_token) problemas.push('para ligar, informe a URL do token');
		if (!dados.url) problemas.push('para ligar, informe a URL da API');
		for (const [campo, , , nome] of SEGREDOS) if (!segredos[campo] && !configurado(atual, campo)) problemas.push(`para ligar, informe ${nome}`);
		const semEscopo = bbpay.ESCOPOS_OBRIGATORIOS.filter((e) => !dados.escopos.includes(e));
		if (semEscopo.length) problemas.push(`para ligar, marque os escopos ${semEscopo.join(' e ')}`);
		if (!crt && !key && !atual.certificado) problemas.push('para ligar, envie o certificado (.crt e .key)');
	}
	return { dados, segredos, certificado, problemas };
}

module.exports.salvar = async function (req, res) {
	if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com o BB Pay', 'alterar');
	const empresa = Number(req.params.id);
	try {
		if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
		if (!await bbpay.temEstrutura()) return res.status(409).json({ message: SEM_COLUNAS });
		const p = await bbpay.parametros(empresa);
		const antes = await paraTela(empresa, p);
		const { dados, segredos, certificado, problemas } = await montarDados(req.body, antes, empresa);
		if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
		const campos = {
			ATIVO: dados.ativo, URL_OAUTH: dados.url_token, URL: dados.url, SCOPE: dados.escopos.join(' '), CARTA_COBRANCA_ID: dados.carta || null,
			...Object.fromEntries(SEGREDOS.filter(([campo]) => segredos[campo]).map(([campo, coluna]) => [coluna, segredos[campo]])),
			...(certificado ? {
				CERTIFICADO_CIFRADO: cofre.cifrar(bbpay.CAMPO_CRT, empresa, certificado.certPem), CERTIFICADO_CHAVE_CIFRADA: cofre.cifrar(bbpay.CAMPO_KEY, empresa, certificado.chavePem),
				CERTIFICADO_TITULAR: texto(certificado.titular).slice(0, 150), CERTIFICADO_DOCUMENTO: texto(certificado.cnpj).slice(0, 14), CERTIFICADO_VALIDADE: certificado.validade,
			} : {}),
		};
		// Credencial ou escopo novo: o token que o desktop guardou deixa de valer
		if (Object.keys(segredos).length || dados.url_token !== antes.url_token || dados.escopos.join(' ') !== antes.escopos.join(' ')) Object.assign(campos, { TOKEN: '', VALIDADE: null });
		const nomes = Object.keys(campos);
		if (p) {
			await db_principal.query(`UPDATE ${PRI()}.integracao_bbpay SET ${nomes.map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...campos, id: p.id } });
		} else {
			await db_principal.query(`INSERT INTO ${PRI()}.integracao_bbpay (EMPRESA_ID, ${nomes.join(', ')}) VALUES (:empresa, ${nomes.map((k) => `:${k}`).join(', ')})`, { type: QueryTypes.INSERT, replacements: { ...campos, empresa } });
		}
		const depois = await paraTela(empresa, await bbpay.parametros(empresa));
		const marcas = Object.fromEntries(Object.keys(segredos).map((campo) => [campo, configurado(antes, campo) ? 'alterado' : 'configurado']));
		await auditoria.registrar(req, { ...LOG, registroId: empresa, acao: p ? 'A' : 'I', descricao: `empresa ${empresa}`, antes: p ? paraLog(antes) : null, depois: paraLog(depois, marcas) });
		if (dados.ativo === 'S') {
			await require('./integracoes').registrarAtivacao(req, empresa, 'bbpay').catch((e) => console.error('BB Pay: falha ao registrar a ativação na loja:', e.message));
		}
		res.json({ message: 'Integração com o BB Pay salva.', data: depois });
	} catch (erro) {
		console.error('Erro em integracao_bbpay.salvar:', erro.message);
		res.status(500).json({ message: 'Erro ao salvar a integração com o BB Pay.' });
	}
};

/** Pede um token ao banco com os dados da tela (ou os gravados). App Key, convênio e certificado só são conferidos ao gerar. */
module.exports.testar = async function (req, res) {
	if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração com o BB Pay', 'testar');
	try {
		if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
		const p = await bbpay.parametros(req.params.id);
		const c = req.body || {};
		const gravada = p ? p.url_token : '';
		const url = texto(c.url_token) || gravada;
		// As credenciais gravadas só vão para o endereço gravado: endereço novo exige digitá-las
		const mesma = url.replace(/\/+$/, '') === gravada.replace(/\/+$/, '');
		const id = texto(c.client_id) || (mesma && p ? p.client_id : '');
		const segredo = texto(c.client_secret) || (mesma && p ? p.client_secret : '');
		if (!url || conferirUrl(url, 'URL do token')) return res.json({ ok: false, motivo: 'Informe a URL do token (endereço completo, começando com https://).' });
		if (!id || !segredo) return res.json({ ok: false, motivo: !mesma && p && p.client_secret ? 'A URL do token mudou: digite o Client ID e o Client Secret de novo para testar o endereço novo.' : 'Informe o Client ID e o Client Secret.' });
		const escopos = Array.isArray(c.escopos) ? c.escopos.map(texto).filter(Boolean) : ((p && p.escopos) || []);
		try {
			await bbpay.testar({ empresa: Number(req.params.id), app_key: '', url_token: url, client_id: id, client_secret: segredo, escopos });
			res.json({ ok: true });
		} catch (e) {
			if (e instanceof ErroLink) return res.json({ ok: false, motivo: e.message });
			throw e;
		}
	} catch (erro) {
		console.error('Erro em integracao_bbpay.testar:', erro.message);
		res.status(500).json({ message: 'Erro ao testar a integração com o BB Pay.' });
	}
};

module.exports.ativa = async function (req, res) {
	res.json({ ativa: await campoTipo.integracaoAtiva(req).catch(() => false) });
};
