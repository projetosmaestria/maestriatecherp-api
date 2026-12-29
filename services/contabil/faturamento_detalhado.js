const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const filtros = require('../../controllers/contabil/faturamento_detalhado_filtros');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado (021.01). SAX desktop:
 * CONTABIL/RelFaturDetalhados.pas + relatorioFaturDetalhado.fr3. Só leitura: a mesma consulta serve a tela, a planilha,
 * o CSV e o PDF. Decisões em docs/contabil/faturamento_detalhado/01_decisoes.md.
 *
 * Notas: todas as gravadas sem erro, pela data de saída/entrada, inclusive só de serviço e conhecimentos de transporte, de
 * qualquer série. O PDF do desktop partia dos itens de produto e deixava as duas de fora; desde 29/12/2026 ele segue estas
 * mesmas regras (consulta conferida nota a nota com esta, nas bases de teste).
 * Impostos: a soma dos itens (mvto_tributos); sem valor nos itens, o da nota. `diverge` marca a nota em que algum
 * imposto dos itens não é igual ao da nota (nas compras é comum: a nota traz o do fornecedor e os itens, o crédito).
 * Totais: entradas, saídas e geral, sem as canceladas, que aparecem na lista.
 */

class ErroFaturamento extends Error {
	constructor(tipo, mensagem) {
		super(mensagem);
		this.tipo = tipo;
	}
}

const { SQL, VALOR, IMPOSTOS, REFORMA, DIVERGE, TIPOS_TRANSACAO, NOMES_SITUACAO_NFE, TOLERANCIA } = filtros;
const MAX_DIAS = 366;
const MAX_CODIGOS = 1000;
const MAX_ITENS = 200;
const VALORES = Object.keys(VALOR);

const { banco } = bancoEmpresa;
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const texto = (v) => String(v ?? '').trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const dataSql = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d'), NULL)`;

function lerData(v) {
	const t = texto(v);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T12:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t && t > '1900-01-01' ? t : null;
}

/** Período obrigatório: as somas dos itens são feitas só para as notas dele. */
function lerPeriodo(q) {
	const de = lerData(q.data_inicial);
	const ate = lerData(q.data_final);
	if (!de || !ate) throw new ErroFaturamento('invalido', 'Informe a data inicial e a data final do período.');
	if (de > ate) throw new ErroFaturamento('invalido', 'A data inicial não pode ser posterior à data final.');
	if ((Date.parse(ate) - Date.parse(de)) / 86400000 >= MAX_DIAS) throw new ErroFaturamento('invalido', `O período pode ter até ${MAX_DIAS} dias.`);
	return { de, ate };
}

/*
 * IBS e CBS dos itens ficam em tabelas que só existem nas bases com o desktop atualizado para a reforma tributária (em
 * 29/12/2026, 12 das 24 bases de teste não as tinham e a tela dava erro em qualquer consulta). Sem elas, IBS e CBS ficam
 * zerados. Só a presença é guardada: a base pode ser atualizada com a API no ar.
 */
const TABELAS_IBSCBS = ['mvto_produtos_ibscbs', 'mvto_servico_ibscbs'];
const ibscbsConferido = bancoEmpresa.porEmpresa(() => ({ existe: false }));
async function temIbsCbs() {
	const cache = ibscbsConferido();
	if (cache.existe) return true;
	const [t] = await consultar('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:tabelas)',
		{ banco: String(banco('principal')), tabelas: TABELAS_IBSCBS });
	cache.existe = Number(t && t.n) === TABELAS_IBSCBS.length;
	return cache.existe;
}

/** Notas com as somas dos itens; `quais` limita as notas somadas (apelido nx); `ibscbs`: a base tem as tabelas de IBS e CBS. */
function from(quais, ibscbs) {
	const colunas = [...new Set(Object.values(IMPOSTOS).map((x) => x.item))];
	const ibs = 'i.VALOR_IBS_ESTADUAL + i.VALOR_IBS_MUNICIPAL ibs, i.VALOR_CBS cbs';
	const reforma = `${quais} AND nx.DATA_EMISSAO >= '${filtros.INICIO_IBSCBS}'`;
	const somaIbsCbs = ibscbs ? `SELECT u.nota, SUM(u.ibs) IBS, SUM(u.cbs) CBS FROM (
			SELECT nx.CODIGO nota, ${ibs} FROM cad_nf nx JOIN mvto_produtos m ON m.CHAVE_MVTO = nx.CODIGO AND m.TIPO = 'F'
				JOIN mvto_produtos_ibscbs i ON i.MOVIMENTO_PRODUTO_ID = m.CODIGO WHERE ${reforma}
			UNION ALL SELECT nx.CODIGO, ${ibs} FROM cad_nf nx JOIN mvto_servicos m ON m.CHAVE_MVTO = nx.CODIGO
				JOIN mvto_servico_ibscbs i ON i.MOVIMENTO_SERVICO_ID = m.CODIGO WHERE ${reforma}) u GROUP BY u.nota`
		: 'SELECT 0 nota, 0 IBS, 0 CBS FROM DUAL WHERE 1 = 0';
	return `cad_nf n
	LEFT JOIN series s ON s.CODIGO = n.SERIE
	LEFT JOIN transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL
	LEFT JOIN empresas e ON e.FILIAL = n.FILIAL
	LEFT JOIN ${banco('publico')}.cad_clie c ON c.CODIGO = n.CODIGO_CLI_FOR AND n.CLI_FOR <> 'F'
	LEFT JOIN ${banco('publico')}.cad_forn f ON f.CODIGO = n.CODIGO_CLI_FOR AND n.CLI_FOR = 'F'
	LEFT JOIN ${banco('publico')}.cad_vend v ON v.CODIGO = n.VEND1
	LEFT JOIN (SELECT b.CHAVE_MVTO, ${colunas.map((c) => `SUM(b.${c}) ${c}`).join(', ')}
		FROM cad_nf nx JOIN mvto_tributos b ON b.CHAVE_MVTO = nx.CODIGO WHERE ${quais} GROUP BY b.CHAVE_MVTO) tr ON tr.CHAVE_MVTO = n.CODIGO
	LEFT JOIN (${somaIbsCbs}) ib ON ib.nota = n.CODIGO`;
}

const SELECT = () => `n.CODIGO codigo, n.FILIAL empresa, ${SQL.EMPRESA} empresa_nome, n.NUMERO_NF numero, TRIM(s.NOME) serie, s.MOD_SINTEGRA modelo,
	${dataSql('n.DATA_SAIDA_ENTRADA')} data, ${dataSql('n.DATA_EMISSAO')} data_emissao, ${SQL.ENT_SAI} operacao, t.TIPO tipo, n.TRANSACAO transacao, TRIM(t.NOME) transacao_nome,
	TRIM(n.CFOP) cfop, n.CLI_FOR cli_for, n.CODIGO_CLI_FOR pessoa, ${SQL.NOME} nome, ${SQL.FANTASIA} fantasia, ${SQL.DOCUMENTO} documento, ${SQL.UF} uf,
	n.CANCELADA cancelada, n.SITUACAO_NFE situacao_nfe, TRIM(n.CHAVE_NFE) chave, n.PEDIDO pedido, TRIM(v.NOME) vendedor,
	${VALORES.filter((k) => !IMPOSTOS[k]).map((k) => `${VALOR[k]} v_${k}`).join(', ')},
	${Object.keys(IMPOSTOS).map((k) => `n.${IMPOSTOS[k].nota} n_${k}, ROUND(COALESCE(tr.${IMPOSTOS[k].item}, 0), 2) i_${k}`).join(', ')}`;

const ORDENACOES = {
	numero: 'n.NUMERO_NF', data: 'n.DATA_SAIDA_ENTRADA', data_emissao: 'n.DATA_EMISSAO', tipo: 't.TIPO', cfop: 'n.CFOP', nome: SQL.NOME, cancelada: 'n.CANCELADA', empresa: 'n.FILIAL',
	modelo: 's.MOD_SINTEGRA', pedido: 'n.PEDIDO', vendedor: 'v.NOME', chave: 'n.CHAVE_NFE', uf: SQL.UF, diverge: DIVERGE, ...VALOR,
};
function ordenacao(pedida) {
	const desempate = 'n.NUMERO_NF, n.CODIGO';
	try {
		const [o] = JSON.parse(pedida || '[]');
		if (o && Object.prototype.hasOwnProperty.call(ORDENACOES, o.campo)) return `${ORDENACOES[o.campo]} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return `n.DATA_SAIDA_ENTRADA, ${desempate}`;
}

/** Cada imposto da linha: valor da nota, soma dos itens, o que vale e se os dois divergem. */
function impostosDa(l) {
	return Object.entries(IMPOSTOS).map(([chave, x]) => {
		const [nota, itens] = [r2(l[`n_${chave}`]), r2(l[`i_${chave}`])];
		return { chave, rotulo: x.rotulo, nota, itens, valor: itens || nota, diverge: !x.base && itens !== 0 && r2(Math.abs(itens - nota)) > TOLERANCIA };
	});
}

function formatar(l) {
	const impostos = impostosDa(l);
	const nomeEmpresa = texto(l.empresa_nome);
	const divergentes = impostos.filter((i) => i.diverge);
	const valores = {};
	for (const k of VALORES.filter((x) => !IMPOSTOS[x])) valores[k] = REFORMA[k] && l[`v_${k}`] === null ? null : r2(l[`v_${k}`]);
	for (const i of impostos) valores[i.chave] = i.valor;
	return {
		codigo: Number(l.codigo), empresa: Number(l.empresa), empresa_nome: nomeEmpresa, empresa_texto: nomeEmpresa ? `${l.empresa} - ${nomeEmpresa}` : String(l.empresa),
		numero: Number(l.numero), serie: texto(l.serie), modelo: texto(l.modelo), data: l.data || null, data_emissao: l.data_emissao || null,
		operacao: l.operacao === 'E' ? 'E' : 'S', tipo: texto(l.tipo), tipo_nome: TIPOS_TRANSACAO[l.tipo] || 'Sem transação', transacao: Number(l.transacao) || 0, transacao_nome: texto(l.transacao_nome),
		cfop: texto(l.cfop), cli_for: l.cli_for === 'F' ? 'F' : 'C', pessoa: Number(l.pessoa) || 0, nome: texto(l.nome), fantasia: texto(l.fantasia), documento: texto(l.documento), uf: texto(l.uf),
		cancelada: l.cancelada === 'S' ? 'S' : 'N', situacao_nfe: texto(l.situacao_nfe), situacao_nfe_nome: NOMES_SITUACAO_NFE[l.situacao_nfe] || '', chave: texto(l.chave), pedido: Number(l.pedido) || null, vendedor: texto(l.vendedor),
		...valores, diverge: divergentes.length ? 'S' : 'N', divergencias: divergentes.map(({ chave, rotulo, nota, itens }) => ({ chave, rotulo, nota, itens })),
	};
}

async function condicoes(req, q) {
	const { de, ate } = lerPeriodo(q);
	const repl = { de, ate };
	const where = [`n.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate AND n.ERRO_GRAV <> 'S'${await filiais.condicao(req, 'n.FILIAL')}`];
	if (Number(q.filial) > 0) { where.push('n.FILIAL = :filial'); repl.filial = Number(q.filial); }
	if (['E', 'S'].includes(q.operacao)) { where.push(`${SQL.ENT_SAI} = :operacao`); repl.operacao = q.operacao; }
	if (Object.prototype.hasOwnProperty.call(TIPOS_TRANSACAO, q.tipo || '')) { where.push('t.TIPO = :tipo'); repl.tipo = q.tipo; }
	if (q.cancelada === 'S') where.push("n.CANCELADA = 'S'");
	if (q.cancelada === 'N') where.push("n.CANCELADA <> 'S'");
	const codigos = texto(q.codigos).split(',').filter((c) => /^\d{1,10}$/.test(c)).map(Number);
	if (codigos.length > MAX_CODIGOS) throw new ErroFaturamento('invalido', `Escolha até ${MAX_CODIGOS} notas por vez.`);
	if (codigos.length) { where.push('n.CODIGO IN (:codigos)'); repl.codigos = codigos; }
	const t = texto(q.texto);
	if (t) {
		repl.busca = curinga(t);
		repl.numero = /^\d{1,15}$/.test(t) ? Number(t) : -1;
		const digitos = t.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
		const doc = /^[\d./-]{3,}$/.test(t) && digitos ? ` OR REPLACE(REPLACE(REPLACE(${SQL.DOCUMENTO}, '.', ''), '-', ''), '/', '') LIKE :documento` : '';
		if (doc) repl.documento = `${digitos}%`;
		where.push(`(n.NUMERO_NF = :numero OR c.NOME LIKE :busca OR c.APELIDO LIKE :busca OR f.RAZAO_SOCIAL LIKE :busca OR f.NOME_FANTASIA LIKE :busca${doc})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroFaturamento('invalido', erro.message);
			throw erro;
		}
	}
	return { where: where.join(' AND '), repl };
}

const DO_PERIODO = 'nx.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate';
const grupoVazio = () => ({ notas: 0, canceladas: 0, divergentes: 0, ...Object.fromEntries(VALORES.map((k) => [k, 0])) });

/** Totais de entradas, saídas e geral. As canceladas são contadas à parte e não somam. */
function montarTotais(linhas) {
	const totais = { entradas: grupoVazio(), saidas: grupoVazio(), geral: grupoVazio() };
	for (const l of linhas) {
		for (const destino of [l.operacao === 'E' ? totais.entradas : totais.saidas, totais.geral]) {
			for (const k of Object.keys(destino)) destino[k] = r2(destino[k] + (Number(l[k]) || 0));
		}
	}
	return totais;
}

/** Notas do filtro com os totais; `somente_total` devolve só a quantidade. */
async function listar(req, q = {}) {
	const { where, repl } = await condicoes(req, q);
	const de = `${from(DO_PERIODO, await temIbsCbs())} WHERE ${where}`;
	if (String(q.somente_total) === '1') {
		const [s] = await consultar(`SELECT COUNT(*) total FROM ${de}`, repl);
		return { total: Number(s.total) || 0 };
	}
	const valida = "n.CANCELADA <> 'S'";
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const [somas, linhas] = await Promise.all([
		consultar(`SELECT ${SQL.ENT_SAI} operacao, COUNT(*) notas, SUM(n.CANCELADA = 'S') canceladas, SUM(${valida} AND ${DIVERGE}) divergentes,
			${VALORES.map((k) => `SUM(IF(${valida}, ${VALOR[k]}, 0)) \`${k}\``).join(', ')} FROM ${de} GROUP BY 1`, repl),
		consultar(`SELECT ${SELECT()} FROM ${de} ORDER BY ${ordenacao(q.ordem)}${pagina}`, repl),
	]);
	const totais = montarTotais(somas);
	return { total: totais.geral.notas, totais, data: linhas.map(formatar) };
}

/** A nota com os impostos lado a lado (itens × nota) e os itens; 404 se não existe ou é de empresa não liberada. */
async function ler(req, id) {
	const codigo = /^\d{1,10}$/.test(String(id)) ? Number(id) : 0;
	const [l] = codigo ? await consultar(`SELECT ${SELECT()} FROM ${from('nx.CODIGO = :codigo', await temIbsCbs())} WHERE n.CODIGO = :codigo AND n.ERRO_GRAV <> 'S'${await filiais.condicao(req, 'n.FILIAL')}`, { codigo }) : [];
	if (!l) throw new ErroFaturamento('nao_encontrado', 'Nota não encontrada.');
	const itens = await consultar(`SELECT * FROM (
		SELECT 'P' tipo, m.ITEM item, m.PRODUTO codigo, TRIM(p.DESCRICAO) descricao, m.CFOP cfop, m.QUANTIDADE quantidade, TRIM(m.UNIDADE) unidade, m.TOTAL - m.VALOR_DESCONTO total
			FROM mvto_produtos m LEFT JOIN ${banco('publico')}.cad_prod p ON p.CODIGO = m.PRODUTO WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F'
		UNION ALL SELECT 'S', m.ITEM, m.SERVICO, TRIM(p.APLICACAO), m.CFOP, m.QUANTIDADE, '', m.TOTAL - m.VALOR_DESCONTO
			FROM mvto_servicos m LEFT JOIN ${banco('publico')}.cad_serv p ON p.CODIGO = m.SERVICO WHERE m.CHAVE_MVTO = :codigo) x
		ORDER BY tipo, item LIMIT ${MAX_ITENS + 1}`, { codigo });
	return {
		...formatar(l), impostos: impostosDa(l), mais_itens: itens.length > MAX_ITENS,
		itens: itens.slice(0, MAX_ITENS).map((i) => ({ tipo: i.tipo, codigo: Number(i.codigo), descricao: texto(i.descricao), cfop: texto(i.cfop), quantidade: Number(i.quantidade) || 0, unidade: texto(i.unidade), total: r2(i.total) })),
	};
}

/** Empresas liberadas e tipos de transação, para os filtros da tela. */
const opcoes = async (req) => ({ empresas: await competenciaFiltros.empresas(req), tipos: Object.entries(TIPOS_TRANSACAO).map(([valor, nome]) => ({ valor, texto: nome })) });
const catalogo = (req) => filtros.catalogo(req, consultar);

module.exports = { listar, ler, opcoes, catalogo, montarTotais, impostosDa, ErroFaturamento };
