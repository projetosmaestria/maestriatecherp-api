const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');
const filiais = require('../../../utils/filiais_usuario');
const fornecedorColaborador = require('../../../utils/fornecedor_colaborador');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Consultas do menu "Mais ações" do serviço (Servicos.pas, menu do botão direito), na ordem do desktop:
 *   clientes():             "Clientes que compraram este serviço (baseado nas últimas compras)" — notas de venda (ClientesServ.pas, 013.06)
 *   fornecedores():         "Fornecedores deste serviço" — os vinculados (for_serv, ForServ.pas, 013.07), com
 *                           gravarFornecedor() (Novo/Alterar do CadForServ.pas) e removerFornecedor() ("Excluir")
 *   comprasFornecedores():  "Fornecedores deste serviço (baseado nas últimas compras)" — notas de compra agrupadas
 *                           por fornecedor (FornecServ.pas, 013.07)
 *
 * Correções em relação ao desktop: a nota da "última compra" do cliente/fornecedor é de fato a mais recente (o desktop
 * agrupava por cliente e mostrava a série/número de uma nota qualquer); a série é a da filial da nota (o desktop ligava
 * só pelo código, e com mais de uma filial trazia a série errada); a ordem é a da última compra de cada um (o desktop
 * ordenava pela data de uma nota qualquer do grupo). Valem as restrições de filial, carteira e fornecedores do
 * colaborador da web.
 */

const PUB = () => cat.PUB();
const PRI = () => cat.PRI();
const n = (v) => Number(v) || 0;
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const paginacao = (q) => ({ limit: Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500), offset: Math.max(parseInt(q.offset, 10) || 0, 0) });
const nomeForn = (x) => String(x.nome_fantasia || '').trim() || String(x.razao_social || '').trim() || `Fornecedor ${x.fornecedor}`;

/** Só as próprias vendas: vendedor sem "ver vendas de outros" (mesma regra da tela de produtos). */
async function soAsProprias(req) {
	if (req.supervisor === 'S') return false;
	const [a, c] = await Promise.all([helper.verificarPermissao('017.13', req.userId), helper.verificarPermissao('395.03', req.userId)]);
	return !a && !c;
}

async function servicoOuErro(codigo) {
	const s = await consulta.bruta(codigo);
	if (!s) throw regras.erro(404, `Serviço ${codigo} não encontrado.`);
	return consulta.basico(s);
}

/** Palavras da busca (até 10, como o desktop): cada uma precisa aparecer em alguma das colunas. */
function condicaoTexto(texto, colunas, r) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	return palavras.map((p, i) => {
		r[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		return `AND (${colunas.map((c) => `${c} LIKE :p${i}`).join(' OR ')})`;
	}).join(' ');
}

const NOTA_TEXTO = (nota) => [nota.serie, nota.nfse || nota.numero].filter(Boolean).join(' - ');

/** Série/número das notas (série da filial da nota), por código. */
async function notasPorCodigo(codigos) {
	const notas = codigos.map(n).filter(Boolean);
	if (!notas.length) return new Map();
	const dados = await b.consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.NUMERO_NFSE nfse, TRIM(se.NOME) serie
		FROM ${PRI()}.cad_nf nf LEFT JOIN ${PRI()}.series se ON se.CODIGO = nf.SERIE AND se.FILIAL = nf.FILIAL WHERE nf.CODIGO IN (:notas)`, { notas });
	return new Map(dados.map((d) => [n(d.codigo), d]));
}

/** "Fornecedores deste serviço": os vinculados (for_serv), da última compra para a mais antiga. q: texto. */
async function fornecedores(req, codigo, q = {}) {
	const s = await servicoOuErro(codigo);
	const r = { servico: s.codigo };
	const busca = condicaoTexto(q.texto, ['f.RAZAO_SOCIAL', 'f.NOME_FANTASIA', 'f.CNPJ'], r);
	const vinculados = await b.consultar(`SELECT fs.FORNECEDOR fornecedor, TRIM(f.RAZAO_SOCIAL) razao_social, TRIM(f.NOME_FANTASIA) nome_fantasia, TRIM(fs.COD_SERV) codigo_fornecedor,
			fs.ULT_COMPRA ultima_compra, fs.ULT_CUSTO ultimo_custo, TRIM(f.TELEFONE) telefone, TRIM(f.CIDADE) cidade, TRIM(f.ESTADO) estado
		FROM ${PRI()}.for_serv fs LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = fs.FORNECEDOR
		WHERE fs.SERVICO = :servico ${busca}${await fornecedorColaborador.condicao(req, 'fs.FORNECEDOR')} ORDER BY fs.ULT_COMPRA DESC, f.RAZAO_SOCIAL LIMIT 500`, r);
	return {
		servico: { codigo: s.codigo, descricao: s.descricao }, total: vinculados.length,
		vinculados: vinculados.map((v) => ({
			fornecedor: helper.verificarCodificarPk(v.fornecedor), fornecedor_codigo: n(v.fornecedor), nome: nomeForn(v), razao_social: v.razao_social || '',
			telefone: v.telefone || '', cidade: v.cidade || '', estado: v.estado || '',
			codigo_fornecedor: v.codigo_fornecedor || '', ultima_compra: consulta.dataIso(v.ultima_compra), ultimo_custo: n(v.ultimo_custo),
		})),
	};
}

/**
 * Confere o vínculo fornecedor × serviço que a tela manda (CadForServ.pas): fornecedor obrigatório no novo; data da
 * última compra opcional (vazia grava a data "zerada", como a coluna do desktop); último custo de 0 a 99.999.999,99
 * em 2 casas; código do serviço no fornecedor até 20 caracteres. Devolve as colunas de for_serv ou lança 422.
 */
function normalizarVinculo(corpo = {}, { novo = true } = {}) {
	const problemas = [];
	const fornecedor = novo ? Number(helper.verificarDecodificarPk(corpo.fornecedor)) || 0 : 0;
	if (novo && fornecedor <= 0) problemas.push('Informe o fornecedor.');
	const dataTexto = String(corpo.ultima_compra ?? '').trim();
	const data = dataValida(dataTexto);
	if (dataTexto && !data) problemas.push('Data da última compra inválida.');
	const textoCusto = String(corpo.ultimo_custo ?? '').trim();
	const custo = typeof corpo.ultimo_custo === 'number' ? corpo.ultimo_custo
		: Number(textoCusto.includes(',') ? textoCusto.replace(/\./g, '').replace(',', '.') : textoCusto || 0);
	if (!Number.isFinite(custo) || custo < 0 || custo > 99999999.99) problemas.push('Último custo deve ser um valor de 0 a 99.999.999,99.');
	const cod = String(corpo.codigo_fornecedor ?? '').trim();
	if (cod.length > 20) problemas.push('Código no fornecedor: no máximo 20 caracteres.');
	if (problemas.length) throw regras.erro(422, problemas.length === 1 ? problemas[0] : 'Revise o fornecedor do serviço.', problemas);
	return { FORNECEDOR: fornecedor, ULT_COMPRA: data || '0000-00-00', ULT_CUSTO: Math.round(custo * 100) / 100, COD_SERV: cod };
}

/** Texto do vínculo para o histórico do serviço. */
const vinculoLog = (v) => (v ? `${v.fornecedor} - ${v.nome}${v.codigo_fornecedor ? ` · cód. ${v.codigo_fornecedor}` : ''} · última compra ${v.ultima_compra ? v.ultima_compra.split('-').reverse().join('/') : '—'} · custo ${b.moeda(v.ultimo_custo)}` : '');

async function lerVinculo(servico, fornecedor, t) {
	const [v] = await b.consultar(`SELECT fs.FORNECEDOR fornecedor, TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) nome, TRIM(fs.COD_SERV) codigo_fornecedor,
			fs.ULT_COMPRA ultima_compra, fs.ULT_CUSTO ultimo_custo
		FROM ${PRI()}.for_serv fs LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = fs.FORNECEDOR WHERE fs.SERVICO = :s AND fs.FORNECEDOR = :f FOR UPDATE`, { s: servico, f: fornecedor }, t);
	return v ? { fornecedor: n(v.fornecedor), nome: v.nome || '', codigo_fornecedor: v.codigo_fornecedor || '', ultima_compra: consulta.dataIso(v.ultima_compra), ultimo_custo: n(v.ultimo_custo) } : null;
}

/**
 * Novo vínculo (fornecedor = null) ou alteração do vínculo do fornecedor com o serviço (CadForServ.pas, "Gravar"):
 * o mesmo fornecedor não entra duas vezes (409); na alteração o fornecedor não muda. Devolve { servico, antes, depois }.
 */
async function gravarFornecedor(req, codigo, fornecedor, corpo) {
	const s = await servicoOuErro(codigo);
	const novo = !fornecedor;
	const c = normalizarVinculo(corpo, { novo });
	const f = novo ? c.FORNECEDOR : n(fornecedor);
	if (novo) {
		const [forn] = await b.consultar(`SELECT CODIGO FROM ${PUB()}.cad_forn WHERE CODIGO = :f`, { f });
		if (!forn) throw regras.erro(422, `Fornecedor ${f} não encontrado.`, [`Fornecedor ${f} não encontrado.`]);
		if (!(await fornecedorColaborador.liberado(req, f))) throw regras.erro(403, fornecedorColaborador.MENSAGEM || 'Fornecedor fora da sua lista de fornecedores.');
	}
	return b.emTransacao(null, async (t) => {
		const antes = await lerVinculo(s.codigo, f, t);
		if (novo && antes) throw regras.erro(409, 'Este fornecedor já está vinculado a este serviço.', ['Este fornecedor já está vinculado a este serviço.']);
		if (!novo && !antes) throw regras.erro(404, 'Este fornecedor não está vinculado ao serviço.');
		const repl = { s: s.codigo, f, data: c.ULT_COMPRA, custo: c.ULT_CUSTO, cod: c.COD_SERV };
		if (novo) {
			await b.executar(`INSERT INTO ${PRI()}.for_serv (FORNECEDOR, SERVICO, ULT_COMPRA, ULT_CUSTO, COD_SERV) VALUES (:f, :s, :data, :custo, :cod)`, repl, t);
		} else {
			await b.executar(`UPDATE ${PRI()}.for_serv SET ULT_COMPRA = :data, ULT_CUSTO = :custo, COD_SERV = :cod WHERE SERVICO = :s AND FORNECEDOR = :f`, repl, t);
		}
		return { servico: s, antes: novo ? null : antes, depois: await lerVinculo(s.codigo, f, t) };
	});
}

/**
 * "Fornecedores deste serviço (baseado nas últimas compras)": notas de compra (transação tipo C, não canceladas) com o
 * serviço, uma linha por fornecedor, da compra mais recente para a mais antiga (FornecServ.pas). q: data_inicial,
 * data_final, texto, offset, limit. Só as empresas liberadas para o usuário e os fornecedores da lista do colaborador.
 */
async function comprasFornecedores(req, codigo, q = {}) {
	const s = await servicoOuErro(codigo);
	const { limit, offset } = paginacao(q);
	const ini = dataValida(q.data_inicial);
	const fim = dataValida(q.data_final);
	const r = { servico: s.codigo, ini, fim, limit, offset };
	const filtros = [
		ini ? 'AND nf.DATA_EMISSAO >= :ini' : '', fim ? 'AND nf.DATA_EMISSAO <= :fim' : '',
		condicaoTexto(q.texto, ['f.RAZAO_SOCIAL', 'f.NOME_FANTASIA', 'f.CNPJ'], r),
		await filiais.condicao(req, 'nf.FILIAL'), await fornecedorColaborador.condicao(req, 'nf.CODIGO_CLI_FOR'),
	].join(' ');
	const base = `FROM ${PRI()}.mvto_servicos ms
		JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = ms.CHAVE_MVTO
		JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'C'
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR
		WHERE ms.SERVICO = :servico AND COALESCE(nf.CANCELADA, 'N') <> 'S' ${filtros}`;
	const [[tot], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(DISTINCT nf.CODIGO_CLI_FOR) total ${base}`, r),
		// A última nota de cada fornecedor: a de maior data e, no empate, a de maior código (e o unitário dela)
		b.consultar(`SELECT nf.CODIGO_CLI_FOR fornecedor, MAX(TRIM(f.RAZAO_SOCIAL)) razao_social, MAX(TRIM(f.NOME_FANTASIA)) nome_fantasia, MAX(TRIM(f.CIDADE)) cidade,
				MAX(TRIM(f.ESTADO)) estado, MAX(TRIM(f.TELEFONE)) telefone, COUNT(DISTINCT nf.CODIGO) compras, SUM(ms.QUANTIDADE) quantidade, SUM(ms.TOTAL) valor,
				MAX(nf.DATA_EMISSAO) ultima,
				SUBSTRING_INDEX(GROUP_CONCAT(nf.CODIGO ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC), ',', 1) ultima_nota,
				SUBSTRING_INDEX(GROUP_CONCAT(ms.VALOR_UNITARIO ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC), ',', 1) ultimo_unitario
			${base} GROUP BY nf.CODIGO_CLI_FOR ORDER BY ultima DESC, razao_social LIMIT :limit OFFSET :offset`, r),
	]);
	const porNota = await notasPorCodigo(linhas.map((l) => l.ultima_nota));
	return {
		servico: { codigo: s.codigo, descricao: s.descricao }, total: n(tot && tot.total), data_inicial: ini || null, data_final: fim || null,
		data: linhas.map((l) => ({
			fornecedor: helper.verificarCodificarPk(l.fornecedor), fornecedor_codigo: n(l.fornecedor), nome: nomeForn(l), razao_social: l.razao_social || '',
			cidade: l.cidade || '', estado: l.estado || '', telefone: l.telefone || '', compras: n(l.compras), quantidade: n(l.quantidade),
			valor: Math.round(n(l.valor) * 100) / 100, ultimo_unitario: n(l.ultimo_unitario), ultima: consulta.dataIso(l.ultima),
			ultima_nota: n(l.ultima_nota), ultima_nota_texto: NOTA_TEXTO(porNota.get(n(l.ultima_nota)) || {}),
		})),
	};
}

/** Remove o vínculo do fornecedor com o serviço (ForServ.pas, "Excluir"). Devolve o vínculo removido. */
async function removerFornecedor(codigo, fornecedor) {
	const s = await servicoOuErro(codigo);
	return b.emTransacao(null, async (t) => {
		const [v] = await b.consultar(`SELECT fs.FORNECEDOR fornecedor, TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) nome
			FROM ${PRI()}.for_serv fs LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = fs.FORNECEDOR WHERE fs.SERVICO = :s AND fs.FORNECEDOR = :f FOR UPDATE`, { s: s.codigo, f: fornecedor }, t);
		if (!v) throw regras.erro(404, 'Este fornecedor não está vinculado ao serviço.');
		await b.executar(`DELETE FROM ${PRI()}.for_serv WHERE SERVICO = :s AND FORNECEDOR = :f`, { s: s.codigo, f: fornecedor }, t);
		return { servico: s, fornecedor: n(v.fornecedor), nome: v.nome || '' };
	});
}

/** Clientes que compraram o serviço (notas de venda), com a última compra de verdade. q: data_inicial, data_final, texto, offset, limit. */
async function clientes(req, codigo, q = {}) {
	const s = await servicoOuErro(codigo);
	const { limit, offset } = paginacao(q);
	const ini = dataValida(q.data_inicial);
	const fim = dataValida(q.data_final);
	const texto = String(q.texto || '').trim();
	const r = { servico: s.codigo, ini, fim, texto: `%${texto.replace(/[\\%_]/g, (c) => '\\' + c)}%`, usuario: n(req.userId), limit, offset };
	const filtros = [
		ini ? 'AND nf.DATA_EMISSAO >= :ini' : '', fim ? 'AND nf.DATA_EMISSAO <= :fim' : '',
		texto ? 'AND (c.NOME LIKE :texto OR c.APELIDO LIKE :texto OR c.CPF LIKE :texto)' : '',
		(await soAsProprias(req)) ? 'AND nf.VEND1 = :usuario' : '',
		await filiais.condicao(req, 'nf.FILIAL'),
	].join(' ');
	const base = `FROM ${PRI()}.mvto_servicos ms
		JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = ms.CHAVE_MVTO
		JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'V'
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR
		WHERE ms.SERVICO = :servico AND COALESCE(nf.CANCELADA, 'N') <> 'S' ${filtros}`;
	const [[tot], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(DISTINCT nf.CODIGO_CLI_FOR) total ${base}`, r),
		// A última nota de cada cliente: a de maior data e, no empate, a de maior código
		b.consultar(`SELECT nf.CODIGO_CLI_FOR cliente, MAX(TRIM(c.NOME)) nome, MAX(TRIM(c.APELIDO)) apelido, MAX(TRIM(c.CIDADE)) cidade, MAX(TRIM(c.ESTADO)) estado,
				MAX(TRIM(c.TELEFONE_COM)) telefone, COUNT(DISTINCT nf.CODIGO) compras, SUM(ms.QUANTIDADE) quantidade, SUM(ms.TOTAL) valor, MAX(nf.DATA_EMISSAO) ultima,
				SUBSTRING_INDEX(GROUP_CONCAT(nf.CODIGO ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC), ',', 1) ultima_nota
			${base} GROUP BY nf.CODIGO_CLI_FOR ORDER BY ultima DESC LIMIT :limit OFFSET :offset`, r),
	]);
	const porNota = await notasPorCodigo(linhas.map((l) => l.ultima_nota));
	return {
		servico: { codigo: s.codigo, descricao: s.descricao }, total: n(tot.total), data_inicial: ini || null, data_final: fim || null,
		data: linhas.map((l) => {
			const nota = porNota.get(n(l.ultima_nota)) || {};
			return {
				cliente: helper.verificarCodificarPk(l.cliente), cliente_codigo: n(l.cliente), nome: l.nome || '', apelido: l.apelido || '', cidade: l.cidade || '', estado: l.estado || '',
				telefone: l.telefone || '', compras: n(l.compras), quantidade: n(l.quantidade), valor: Math.round(n(l.valor) * 100) / 100, ultima: consulta.dataIso(l.ultima),
				ultima_nota: n(l.ultima_nota), ultima_nota_texto: NOTA_TEXTO(nota),
			};
		}),
	};
}

module.exports = { fornecedores, gravarFornecedor, removerFornecedor, comprasFornecedores, clientes, normalizarVinculo, vinculoLog };
