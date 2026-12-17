const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const receber = require('./contas_receber_filtros');

/*
 * Filtro avançado e colunas da grid de Financeiro > Recebimentos > Cobranças (controllers/financeiro/cobranca.js).
 * A listagem é a mesma de ct_receb (apelido "ct_receb"), então os campos e as colunas de Contas a receber valem aqui;
 * por cima deles entram os campos próprios da cobrança (boleto impresso, duplicata impressa, remessa/registro,
 * e-mail enviado, carta de cobrança). Ao incluir campos em Contas a receber eles aparecem aqui também.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });
const sn = (cond) => `IF(${cond}, 'S', 'N')`;

/** Em remessa ou registrado na API do banco (desktop: EM_REMESSA = 'S' ou DATA_REGISTRO_BOLETO_API preenchida). */
const EM_REMESSA = "(ct_receb.EM_REMESSA = 'S' OR ct_receb.DATA_REGISTRO_BOLETO_API IS NOT NULL)";
/*
 * Cobrança enviada hoje. Pela tela (desktop): DATA_ULTIMA_COBRANCA = hoje. Automática: registro de hoje em
 * cobranca_conta_receber com ENVIO_ID > 0 (o desktop compara a data sem aspas e acaba pegando qualquer envio já feito).
 */
const CARTA_HOJE = (automatica) => (automatica
	? `EXISTS (SELECT 1 FROM ${FIN()}.cobranca_conta_receber cc WHERE cc.CONTA_RECEBER_ID = ct_receb.CODIGO AND cc.DATA_ENVIADO >= CURDATE() AND cc.ENVIO_ID > 0)`
	: '(ct_receb.DATA_ULTIMA_COBRANCA = CURDATE())');
const ULTIMA_CARTA = () => `(SELECT MAX(cc.DATA_ENVIADO) FROM ${FIN()}.cobranca_conta_receber cc WHERE cc.CONTA_RECEBER_ID = ct_receb.CODIGO)`;

/*
 * Cobrança registrada pelo SAX Web (services/financeiro/cobranca_bancaria): situação do último boleto do título no banco.
 * A tabela só existe nas empresas com o script_cobranca_bancaria.sql aplicado: sem ela, a coluna e o campo do filtro
 * ficam fora do catálogo (permitido). A existência é conferida no information_schema e guardada por 10 minutos.
 */
const BOLETO_BANCO = () => `(SELECT X.SITUACAO FROM ${FIN()}.cobranca_titulo X WHERE X.CONTA_RECEBER_ID = ct_receb.CODIGO ORDER BY X.ID DESC LIMIT 1)`;
const SITUACOES_BANCO = [
	{ valor: 'PENDENTE', texto: 'Na fila para o banco' },
	{ valor: 'ENVIADO', texto: 'Enviado em remessa (aguardando o banco)' },
	{ valor: 'REGISTRADO', texto: 'Registrado no banco' },
	{ valor: 'REJEITADO', texto: 'Rejeitado pelo banco' },
	{ valor: 'LIQUIDADO', texto: 'Pago no banco' },
	{ valor: 'BAIXADO', texto: 'Baixado no banco' },
];
const CHAVES_BANCO = new Set(['boleto_banco']);
const cacheTabela = new Map();
async function temCobrancaBancaria() {
	const banco = `${P()}_financeiro`;
	const guardado = cacheTabela.get(banco);
	if (guardado && Date.now() - guardado.em < 10 * 60 * 1000) return guardado.existe;
	let existe = false;
	try {
		const [l] = await consultar("SELECT COUNT(*) q FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cobranca_titulo'", { banco });
		existe = Number(l && l.q) > 0;
	} catch (e) {
		existe = false;
	}
	cacheTabela.set(banco, { existe, em: Date.now() });
	return existe;
}

/** A empresa usa a cobrança registrada pelo SAX Web (algum convênio ativo ou boleto já registrado)? Guardado por 1 minuto. */
const cacheUso = new Map();
async function cobrancaRegistradaEmUso() {
	if (!(await temCobrancaBancaria())) return false;
	const banco = `${P()}_financeiro`;
	const guardado = cacheUso.get(banco);
	if (guardado && Date.now() - guardado.em < 60 * 1000) return guardado.uso;
	let uso = false;
	try {
		const [l] = await consultar(`SELECT (EXISTS (SELECT 1 FROM ${FIN()}.cobranca_convenio WHERE ATIVO = 'S') OR EXISTS (SELECT 1 FROM ${FIN()}.cobranca_titulo)) AS uso`);
		uso = Number(l && l.uso) > 0;
	} catch (e) {
		uso = false;
	}
	cacheUso.set(banco, { uso, em: Date.now() });
	return uso;
}

/**
 * Situação no banco do último boleto do SAX Web de cada título (códigos sem codificação). Mapa vazio quando a empresa não
 * tem o script da cobrança registrada ou nenhum dos títulos tem boleto do SAX Web.
 */
async function boletosNoBanco(codigos) {
	const lista = (codigos || []).map((c) => Number(c) || 0).filter((c) => c > 0);
	if (!lista.length || !(await temCobrancaBancaria())) return new Map();
	try {
		// eslint-disable-next-line global-require
		const servico = require('../../services/financeiro/cobranca_bancaria');
		const mapa = await servico.situacaoDosTitulos(lista);
		await canaisDosBoletos(mapa);
		return mapa;
	} catch (erro) {
		console.error('Situação dos boletos no banco:', erro.message);
		return new Map();
	}
}

/**
 * Canal do convênio de cada boleto (API, CNAB240 ou CNAB400) e a remessa em que a entrada foi: as telas mudam os textos (no
 * CNAB, "na fila da remessa"; a 2ª via do banco e a prorrogação/baixa imediatas são só da API). Sem a coluna (base sem
 * a etapa 2), fica sem canal e a tela trata como API.
 */
async function canaisDosBoletos(mapa) {
	const ids = [...mapa.values()].map((x) => Number(x.id) || 0).filter((x) => x > 0);
	if (!ids.length) return;
	try {
		const linhas = await consultar(`SELECT X.ID AS id, C.CANAL AS canal, IFNULL(R.NOME_ARQUIVO, '') AS remessa
			FROM ${FIN()}.cobranca_titulo X JOIN ${FIN()}.cobranca_convenio C ON C.ID = X.CONVENIO_ID
			LEFT JOIN ${FIN()}.cobranca_remessa R ON R.ID = X.REMESSA_ID WHERE X.ID IN (:ids)`, { ids });
		const porId = new Map(linhas.map((l) => [Number(l.id), l]));
		mapa.forEach((x) => {
			const l = porId.get(Number(x.id));
			if (l) { x.canal = l.canal; x.remessa = l.remessa; }
		});
	} catch (e) {
		// Base sem a etapa 2 (cobranca_remessa/REMESSA_ID): fica sem canal
	}
}

/** O que as telas recebem de um boleto do SAX Web (null = título sem boleto do SAX Web). */
const boletoBanco = (x) => (x ? {
	situacao: x.situacao, nosso_numero: x.nosso_numero || '', mensagem: x.mensagem || '', comando_pendente: x.comando_pendente || '',
	pagamento_avisado: !!x.pagamento_avisado, tem_pix: !!x.pix, canal: x.canal || 'API', remessa: x.remessa || '',
	// O banco emite a 2ª via em PDF pela API (Sicoob e Inter); sem ela, a tela indica a 2ª via do boleto em Cobranças
	pdf_banco: x.pdf_banco === undefined ? true : !!x.pdf_banco, banco: x.banco || '',
} : null);

function campos() {
	const base = receber.campos();
	return {
		...base,
		boleto_impresso: { rotulo: 'Boleto impresso', grupo: 'Cobrança', tipo: 'sn', sql: sn("ct_receb.IMPRESSO = 'S'") },
		duplicata_impressa: { rotulo: 'Duplicata impressa', grupo: 'Cobrança', tipo: 'sn', sql: sn("ct_receb.IMPRES_DUPLIC = 'S'") },
		em_remessa: { rotulo: 'Em remessa ou registrado no banco', grupo: 'Cobrança', tipo: 'sn', sql: sn(EM_REMESSA) },
		boleto_email: { rotulo: 'Boleto enviado por e-mail', grupo: 'Cobrança', tipo: 'sn', sql: sn("ct_receb.STATUS_ENVIO_EMAIL = 'ENVIADO'") },
		data_envio_boleto: { rotulo: 'Envio do boleto por e-mail', grupo: 'Cobrança', tipo: 'data', sql: 'DATE(ct_receb.DATA_ENVIO_BOLETO_EMAIL)' },
		data_ultima_cobranca: { rotulo: 'Última cobrança', grupo: 'Cobrança', tipo: 'data', sql: 'ct_receb.DATA_ULTIMA_COBRANCA' },
		get carta_hoje() { return { rotulo: 'Cobrança enviada hoje (pela tela)', grupo: 'Cobrança', tipo: 'sn', sql: sn(CARTA_HOJE(false)) }; },
		get carta_automatica_hoje() { return { rotulo: 'Cobrança automática enviada hoje', grupo: 'Cobrança', tipo: 'sn', sql: sn(CARTA_HOJE(true)) }; },
		get ultima_carta() { return { rotulo: 'Última carta de cobrança', grupo: 'Cobrança', tipo: 'data', sql: `DATE(${ULTIMA_CARTA()})` }; },
		get boleto_banco() {
			return {
				rotulo: 'Boleto no banco (cobrança registrada pelo MaestriaTech)', grupo: 'Cobrança', tipo: 'lista', valorTexto: true, sql: BOLETO_BANCO(),
				semValor: `(${BOLETO_BANCO()} IS NULL)`, ajuda: 'Situação do boleto registrado pelo MaestriaTech na API do banco. "Sem valor" = título sem boleto do MaestriaTech.',
			};
		},
		// Filtros da tela do desktop que ficam no filtro avançado
		get numero_nf() { return { rotulo: 'Número da NF-e', grupo: 'Título', tipo: 'numero', sql: `(SELECT nf.NUMERO_NF FROM ${P()}_principal.cad_nf nf WHERE nf.CODIGO = ct_receb.CHAVE_MVTO AND ct_receb.CHAVE_MVTO > 0)` }; },
		get bordero_desconto() { return { rotulo: 'Desconto de duplicatas (código)', grupo: 'Cobrança', tipo: 'numero', sql: `(SELECT MAX(sd.COD_DESC) FROM ${FIN()}.sai_duplic sd WHERE sd.COD_DUPLIC = ct_receb.CODIGO)` }; },
		get ordem_faturamento() {
			return {
				rotulo: 'Ordem de faturamento (código)', grupo: 'Título', tipo: 'numero',
				sql: `(SELECT MAX(f.ORDEM) FROM ${P()}_principal.fatur_ordem f JOIN ${P()}_principal.ordens_fatur o ON o.CODIGO = f.ORDEM WHERE o.SITUACAO = 'F' AND f.FATUR = ct_receb.CHAVE_MVTO AND ct_receb.CHAVE_MVTO > 0)`,
			};
		},
		get cliente_com_vencidos() {
			return {
				rotulo: 'Cliente com títulos vencidos', grupo: 'Cliente', tipo: 'sn',
				sql: sn(`EXISTS (SELECT 1 FROM ${FIN()}.ct_receb v WHERE v.CLIENTE = ct_receb.CLIENTE AND v.VENCIMENTO < CURDATE() AND v.VENCIMENTO > '1900-01-01'
					AND IFNULL(v.VALOR_PAGO, 0) <= 0 AND (v.DATA_PGTO IS NULL OR v.DATA_PGTO <= '1900-01-01') AND IFNULL(v.AGRUP_DESTINO, 0) = 0
					AND (v.INADIMPLENCIA IS NULL OR v.INADIMPLENCIA <= '1900-01-01'))`),
			};
		},
	};
}

/*
 * Colunas: as de Contas a receber mais as da cobrança. Padrão como a grade do desktop (lançamento, vencimento,
 * documento, bloqueto, cliente, valor, impresso, em remessa, e-mail, celular).
 */
function colunas() {
	const base = receber.colunas();
	const padrao = new Set(['codigo', 'cliente', 'vencimento', 'valor', 'situacao', 'num_bloqueto', 'cobranca']);
	const lista = {};
	Object.entries(base).forEach(([chave, c]) => {
		// getters de Contas a receber são lidos agora (usam o prefixo da empresa da requisição)
		lista[chave] = { ...c, padrao: padrao.has(chave) };
		// A situação da cobrança logo depois do valor (é a informação principal desta tela)
		if (chave === 'valor') {
			lista.cobranca = { rotulo: 'Cobrança', grupo: 'Cobrança', tipo: 'cobranca', padrao: true, dado: 'cobranca', ordem: false };
			// Situação do boleto registrado pelo SAX Web (também aparece como selo na coluna Cobrança)
			lista.boleto_banco = { rotulo: 'Boleto no banco', grupo: 'Cobrança', tipo: 'boleto_banco', dado: 'boleto_banco', ordem: false };
		}
	});
	return {
		...lista,
		contato: { rotulo: 'E-mail e celular', grupo: 'Cliente', tipo: 'contato', dado: 'contato', ordem: false },
		data_ultima_cobranca: { rotulo: 'Última cobrança', grupo: 'Cobrança', tipo: 'data', dado: 'data_ultima_cobranca', ordem: 'data_ultima_cobranca' },
		data_envio_boleto: { rotulo: 'Boleto enviado em', grupo: 'Cobrança', tipo: 'data', sql: "IF(ct_receb.DATA_ENVIO_BOLETO_EMAIL > '1900-01-01', DATE_FORMAT(ct_receb.DATA_ENVIO_BOLETO_EMAIL, '%Y-%m-%d'), NULL)" },
		get ultima_carta() { return { rotulo: 'Última carta', grupo: 'Cobrança', tipo: 'data', sql: `DATE_FORMAT(${ULTIMA_CARTA()}, '%Y-%m-%d')` }; },
		linha_digitavel: { rotulo: 'Linha digitável', grupo: 'Cobrança', tipo: 'texto', dado: 'linha_digitavel', ordem: false },
		nome_remessa: { rotulo: 'Arquivo de remessa', grupo: 'Cobrança', tipo: 'texto', sql: "NULLIF(TRIM(ct_receb.NOME_REMESSA), '')" },
	};
}

const ATALHOS = [
	{ nome: 'Vencidos e não recebidos', definicao: { op: 'E', itens: [{ campo: 'vencimento', operador: 'vencido' }] } },
	{ nome: 'Vencem nos próximos 7 dias', definicao: { op: 'E', itens: [{ campo: 'vencimento', operador: 'proximos_7' }] } },
	{ nome: 'Com boleto e ainda não enviado por e-mail', definicao: { op: 'E', itens: [{ campo: 'com_boleto', operador: 'sim' }, { campo: 'boleto_email', operador: 'nao' }] } },
	{ nome: 'Sem carta de cobrança hoje', definicao: { op: 'E', itens: [{ campo: 'carta_hoje', operador: 'nao' }, { campo: 'carta_automatica_hoje', operador: 'nao' }] } },
	{ nome: 'Em cartório, caução ou perdidos', definicao: { op: 'OU', itens: [{ campo: 'em_cartorio', operador: 'sim' }, { campo: 'em_caucao', operador: 'sim' }, { campo: 'perdido', operador: 'sim' }] } },
];

const ATALHOS_BANCO = [
	{ nome: 'Boleto rejeitado pelo banco', definicao: { op: 'E', itens: [{ campo: 'boleto_banco', operador: 'em', valor: ['REJEITADO'] }] } },
	{ nome: 'Boleto na fila para o banco', definicao: { op: 'E', itens: [{ campo: 'boleto_banco', operador: 'em', valor: ['PENDENTE'] }] } },
	{ nome: 'Boleto em remessa, aguardando o banco', definicao: { op: 'E', itens: [{ campo: 'boleto_banco', operador: 'em', valor: ['ENVIADO'] }] } },
];

/** Campos e colunas da cobrança registrada só nas empresas com o script aplicado (os demais, para todos). */
async function permitido() {
	const banco = await temCobrancaBancaria();
	return (chave) => banco || !CHAVES_BANCO.has(chave);
}

/** GET /cobranca/filtros — o catálogo de Contas a receber com os campos da cobrança. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const prin = `${P()}_principal`;
		const [empresas, planos, centros, tipos, projetos, colaboradores, series, redes, formas] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${prin}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) texto FROM ${prin}.plano_financeiro WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${prin}.centro_custo WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(TRIM(NOME), ' (empresa ', FILIAL, ')') texto FROM ${FIN()}.tip_rece WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT ID_PROJETO valor, TRIM(DESCRICAO) texto FROM ${pub}.projeto WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(TRIM(NOME), ' (empresa ', FILIAL, ')') texto FROM ${prin}.series WHERE TRIM(NOME) <> '' ORDER BY FILIAL, NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.redes_grupos WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM ${pub}.cad_fpgt WHERE TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
		]);
		const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
		const opcoes = {
			filial: empresas, plano_financeiro: planos, centro_custo: centros, tipo_recebimento: tipos, projeto: projetos,
			vendedor: colaboradores, serie: series, rede: redes, forma_pagamento: formas, cliente_uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
			boleto_banco: SITUACOES_BANCO,
		};
		const banco = await temCobrancaBancaria();
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: banco ? [...ATALHOS, ...ATALHOS_BANCO] : ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da cobrança:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, temCobrancaBancaria, cobrancaRegistradaEmUso, boletosNoBanco, boletoBanco, SITUACOES_BANCO, EM_REMESSA, CARTA_HOJE,
};
