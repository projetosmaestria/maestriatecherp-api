const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');
const filiais = require('../../../utils/filiais_usuario');
const fornecedorColaborador = require('../../../utils/fornecedor_colaborador');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Consultas do menu "Mais ações" do serviço (Servicos.pas, menu do botão direito):
 *   fornecedores(): os vinculados ao serviço (for_serv, ForServ.pas) e as últimas compras (notas de compra, FornecServ.pas)
 *   clientes():     quem comprou o serviço (notas de venda, ClientesServ.pas)
 *
 * Correções em relação ao desktop: a nota da "última compra" do cliente é de fato a mais recente (o desktop agrupava
 * por cliente e mostrava a série/número de uma nota qualquer); a série é a da filial da nota (o desktop ligava só pelo
 * código, e com mais de uma filial trazia a série errada); as compras saem na ordem da data (o desktop ordenava pela
 * data de uma nota qualquer do grupo). Valem as restrições de filial, carteira e fornecedores do colaborador da web.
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

/** Fornecedores vinculados e últimas compras do serviço. */
async function fornecedores(req, codigo) {
	const s = await servicoOuErro(codigo);
	const r = { servico: s.codigo };
	const restricao = (coluna) => fornecedorColaborador.condicao(req, coluna);
	const [vinculados, compras] = await Promise.all([
		b.consultar(`SELECT fs.FORNECEDOR fornecedor, TRIM(f.RAZAO_SOCIAL) razao_social, TRIM(f.NOME_FANTASIA) nome_fantasia, TRIM(fs.COD_SERV) codigo_fornecedor,
				fs.ULT_COMPRA ultima_compra, fs.ULT_CUSTO ultimo_custo, TRIM(f.TELEFONE) telefone
			FROM ${PRI()}.for_serv fs LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = fs.FORNECEDOR
			WHERE fs.SERVICO = :servico${await restricao('fs.FORNECEDOR')} ORDER BY fs.ULT_COMPRA DESC, f.RAZAO_SOCIAL LIMIT 200`, r),
		b.consultar(`SELECT nf.CODIGO nota_codigo, nf.NUMERO_NF nota, nf.NUMERO_NFSE nfse, nf.DATA_EMISSAO data, nf.CODIGO_CLI_FOR fornecedor,
				TRIM(f.RAZAO_SOCIAL) razao_social, TRIM(f.NOME_FANTASIA) nome_fantasia, ms.QUANTIDADE quantidade, ms.VALOR_UNITARIO unitario, ms.TOTAL total
			FROM ${PRI()}.mvto_servicos ms
			JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = ms.CHAVE_MVTO
			JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'C'
			LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR
			WHERE ms.SERVICO = :servico AND COALESCE(nf.CANCELADA, 'N') <> 'S'
			${await filiais.condicao(req, 'nf.FILIAL')}${await restricao('nf.CODIGO_CLI_FOR')}
			ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 100`, r),
	]);
	return {
		servico: { codigo: s.codigo, descricao: s.descricao },
		vinculados: vinculados.map((v) => ({
			fornecedor: helper.verificarCodificarPk(v.fornecedor), fornecedor_codigo: n(v.fornecedor), nome: nomeForn(v), razao_social: v.razao_social || '', telefone: v.telefone || '',
			codigo_fornecedor: v.codigo_fornecedor || '', ultima_compra: consulta.dataIso(v.ultima_compra), ultimo_custo: n(v.ultimo_custo),
		})),
		compras: compras.map((c) => ({
			nota_codigo: n(c.nota_codigo), nota: c.nfse || c.nota || '', data: consulta.dataIso(c.data), fornecedor: helper.verificarCodificarPk(c.fornecedor), nome: nomeForn(c),
			quantidade: n(c.quantidade), unitario: n(c.unitario), total: n(c.total),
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
	// Série/número da última nota de cada cliente (série da filial da nota)
	const notas = linhas.map((l) => n(l.ultima_nota)).filter(Boolean);
	const dados = notas.length ? await b.consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.NUMERO_NFSE nfse, TRIM(se.NOME) serie
		FROM ${PRI()}.cad_nf nf LEFT JOIN ${PRI()}.series se ON se.CODIGO = nf.SERIE AND se.FILIAL = nf.FILIAL WHERE nf.CODIGO IN (:notas)`, { notas }) : [];
	const porNota = new Map(dados.map((d) => [n(d.codigo), d]));
	return {
		servico: { codigo: s.codigo, descricao: s.descricao }, total: n(tot.total), data_inicial: ini || null, data_final: fim || null,
		data: linhas.map((l) => {
			const nota = porNota.get(n(l.ultima_nota)) || {};
			return {
				cliente: helper.verificarCodificarPk(l.cliente), cliente_codigo: n(l.cliente), nome: l.nome || '', apelido: l.apelido || '', cidade: l.cidade || '', estado: l.estado || '',
				telefone: l.telefone || '', compras: n(l.compras), quantidade: n(l.quantidade), valor: Math.round(n(l.valor) * 100) / 100, ultima: consulta.dataIso(l.ultima),
				ultima_nota: n(l.ultima_nota), ultima_nota_texto: [nota.serie, nota.nfse || nota.numero].filter(Boolean).join(' - '),
			};
		}),
	};
}

module.exports = { fornecedores, removerFornecedor, clientes };
