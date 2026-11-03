const b = require('../baixa/banco');

/*
 * Regras de texto do extrato ("Textos padrão" do desktop, uCadastroTextoExtrato.pas; tabela cad_extratobanco_texto):
 * quando o histórico da linha do banco contém o texto, a conciliação sugere a regra. Tarifa (tipo T) com "gera contas a
 * pagar" lança uma conta a pagar já baixada e conciliada; sem isso, um lançamento direto conciliado com o plano e o centro
 * de custo da regra. Validações do desktop: tipo e texto obrigatórios; "gera contas a pagar" exige fornecedor ativo e
 * tipo de pagamento; não repete (conta, banco, texto) — aqui sem diferenciar maiúsculas de minúsculas. Plano financeiro
 * obrigatório no SAX Web (sem ele a regra não tem como lançar).
 */

const ROTULOS = {
	descricao: 'Texto do extrato', tipo: 'Tipo', conta: 'Conta', banco: 'Banco', plano: 'Plano financeiro', centro: 'Centro de custo', historico: 'Histórico',
	gera_pagar: 'Gera conta a pagar', fornecedor: 'Fornecedor', filial: 'Empresa', tipo_recebimento: 'Tipo de pagamento',
};

function listar(t = null) {
	return b.consultar(`SELECT x.CODIGO AS codigo, CONVERT(x.DESCRICAO USING utf8) AS descricao, x.TIPO_TEXTO_ID AS tipo, tp.DESCRICAO AS tipo_nome, tp.TIPO_TEXTO AS tipo_texto,
		IFNULL(x.CT_MOVTO_ID, 0) AS conta, (SELECT TRIM(c.NOME) FROM ${b.FIN()}.ct_mvto c WHERE c.CODIGO = x.CT_MOVTO_ID) AS conta_nome, TRIM(x.BANCO) AS banco,
		IFNULL(x.CENTRO_CUSTO, 0) AS plano, (SELECT pf.NOME FROM ${b.PRI()}.plano_financeiro pf WHERE pf.CODIGO = x.CENTRO_CUSTO) AS plano_nome,
		IFNULL(x.LIG_ID_CENTROCUSTO, 0) AS centro, (SELECT cc.NOME FROM ${b.PRI()}.centro_custo cc WHERE cc.CODIGO = x.LIG_ID_CENTROCUSTO) AS centro_nome,
		CONVERT(x.HISTORICO USING utf8) AS historico, IFNULL(x.GERA_CONTAS_A_PAGAR, 'N') AS gera_pagar, IFNULL(x.FORNECEDOR_ID, 0) AS fornecedor,
		(SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL) FROM ${b.PUB()}.cad_forn f WHERE f.CODIGO = x.FORNECEDOR_ID) AS fornecedor_nome,
		IFNULL(x.FILIAL_ID, 0) AS filial, IFNULL(x.TIPO_RECEBIMENTO_ID, 0) AS tipo_recebimento,
		(SELECT tr.NOME FROM ${b.FIN()}.tip_rece tr WHERE tr.CODIGO = x.TIPO_RECEBIMENTO_ID) AS tipo_recebimento_nome
		FROM ${b.PUB()}.cad_extratobanco_texto x LEFT JOIN ${b.PUB()}.cad_extratobanco_tipo tp ON tp.CODIGO = x.TIPO_TEXTO_ID
		ORDER BY x.DESCRICAO`, {}, t);
}

async function ler(t, codigo) {
	return (await listar(t)).find((r) => Number(r.codigo) === Number(codigo)) || null;
}

function tipos(t = null) {
	return b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao, TIPO_TEXTO AS tipo_texto FROM ${b.PUB()}.cad_extratobanco_tipo ORDER BY CODIGO`, {}, t);
}

/** Confere e normaliza; lança ErroBaixa 422 com todos os problemas. */
async function validar(t, corpo, codigo = 0) {
	const d = {
		descricao: String(corpo.descricao || '').trim(), tipo: Number(corpo.tipo) || 0, conta: Number(corpo.conta) || 0, banco: String(corpo.banco || '').trim().slice(0, 5),
		plano: Number(corpo.plano) || 0, centro: Number(corpo.centro) || 0, historico: String(corpo.historico || '').trim(), gera_pagar: corpo.gera_pagar === 'S' || corpo.gera_pagar === true ? 'S' : 'N',
		fornecedor: Number(corpo.fornecedor) || 0, filial: Number(corpo.filial) || 0, tipo_recebimento: Number(corpo.tipo_recebimento) || 0,
	};
	const erros = [];
	if (d.descricao.length < 2) erros.push('Informe o texto que aparece no extrato (ao menos 2 caracteres).');
	if (d.descricao.length > 50) erros.push('O texto do extrato tem no máximo 50 caracteres.');
	const [tp] = d.tipo ? await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_extratobanco_tipo WHERE CODIGO = :c`, { c: d.tipo }, t) : [];
	if (!tp) erros.push('Escolha o tipo (tarifa, fornecedor, cliente ou banco).');
	if (!d.plano) erros.push('Informe o plano financeiro.');
	else if (!(await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: d.plano }, t)).length) erros.push(`Plano financeiro ${d.plano} não encontrado.`);
	if (d.centro && !(await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: d.centro }, t)).length) erros.push(`Centro de custo ${d.centro} não encontrado.`);
	if (d.conta) {
		const [c] = await b.consultar(`SELECT BANCO AS banco FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, { c: d.conta }, t);
		if (!c) erros.push(`Conta ${d.conta} não encontrada.`);
		else if (!d.banco) d.banco = String(c.banco || '').slice(0, 5);
	}
	if (d.gera_pagar === 'S') {
		if (!d.fornecedor) erros.push('Com "gera conta a pagar", informe o fornecedor.');
		else {
			const [f] = await b.consultar(`SELECT ATIVO AS ativo FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: d.fornecedor }, t);
			if (!f) erros.push(`Fornecedor ${d.fornecedor} não encontrado.`);
			else if (String(f.ativo || 'S').toUpperCase() === 'N') erros.push(`O fornecedor ${d.fornecedor} está inativo.`);
		}
		if (!d.tipo_recebimento) erros.push('Com "gera conta a pagar", informe o tipo de pagamento.');
		else if (!(await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: d.tipo_recebimento }, t)).length) erros.push(`Tipo de pagamento ${d.tipo_recebimento} não encontrado.`);
		if (d.filial && !(await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, { c: d.filial }, t)).length) erros.push(`Empresa ${d.filial} não encontrada.`);
	}
	if (d.descricao) {
		const [rep] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_extratobanco_texto WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:d)
			AND IFNULL(CT_MOVTO_ID, 0) = :conta AND IFNULL(TRIM(BANCO), '') = :banco AND CODIGO <> :codigo`, { d: d.descricao, conta: d.conta, banco: d.banco, codigo: Number(codigo) || 0 }, t);
		if (rep) erros.push(`Já existe a regra ${rep.codigo} com o texto "${d.descricao}" para esta conta/banco.`);
	}
	if (erros.length) throw new b.ErroBaixa(422, erros.join(' '), { erros });
	return d;
}

async function gravar(corpo, codigo = 0) {
	return b.emTransacao(null, async (t) => {
		const antes = codigo ? await ler(t, codigo) : null;
		if (codigo && !antes) throw new b.ErroBaixa(404, `Regra ${codigo} não encontrada.`);
		const d = await validar(t, corpo, codigo);
		const valores = {
			descricao: d.descricao, tipo: d.tipo, conta: d.conta || null, banco: d.banco, plano: d.plano, centro: d.centro, historico: d.historico, gera: d.gera_pagar,
			fornecedor: d.gera_pagar === 'S' ? d.fornecedor : 0, filial: d.gera_pagar === 'S' ? d.filial : 0, tipoRec: d.gera_pagar === 'S' ? d.tipo_recebimento : 0, codigo,
		};
		let id = codigo;
		if (codigo) {
			await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_texto SET DESCRICAO = :descricao, TIPO_TEXTO_ID = :tipo, CT_MOVTO_ID = :conta, BANCO = :banco, CENTRO_CUSTO = :plano,
				LIG_ID_CENTROCUSTO = :centro, HISTORICO = :historico, GERA_CONTAS_A_PAGAR = :gera, FORNECEDOR_ID = :fornecedor, FILIAL_ID = :filial, TIPO_RECEBIMENTO_ID = :tipoRec
				WHERE CODIGO = :codigo`, valores, t);
		} else {
			id = await b.inserir(`INSERT INTO ${b.PUB()}.cad_extratobanco_texto (DESCRICAO, TIPO_TEXTO_ID, CT_MOVTO_ID, BANCO, CENTRO_CUSTO, LIG_ID_CENTROCUSTO, HISTORICO,
				GERA_CONTAS_A_PAGAR, FORNECEDOR_ID, FILIAL_ID, TIPO_RECEBIMENTO_ID) VALUES (:descricao, :tipo, :conta, :banco, :plano, :centro, :historico, :gera, :fornecedor, :filial, :tipoRec)`, valores, t);
		}
		// Como o desktop (BuscaLancamentos): o tipo do texto vale para as linhas pendentes que contêm o texto
		await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET TIPO_TEXTO_ID = :tipo WHERE IFNULL(CONCILIADO, 'N') <> 'S' AND UPPER(DESCRICAO) LIKE CONCAT('%', UPPER(:d), '%')
			${d.conta ? 'AND CT_MOVTO_ID = :conta' : ''}`, { tipo: d.tipo, d: d.descricao, conta: d.conta }, t);
		const depois = await ler(t, id);
		return { codigo: id, antes, depois };
	});
}

async function excluir(codigo) {
	return b.emTransacao(null, async (t) => {
		const antes = await ler(t, codigo);
		if (!antes) throw new b.ErroBaixa(404, `Regra ${codigo} não encontrada.`);
		await b.executar(`DELETE FROM ${b.PUB()}.cad_extratobanco_texto WHERE CODIGO = :c`, { c: Number(codigo) }, t);
		// Linhas pendentes que sugeriam a regra voltam ao automático
		await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET SUGESTAO_TIPO = NULL, SUGESTAO_ID = NULL, SUGESTAO_NIVEL = NULL, SUGESTAO_MOTIVO = NULL, SUGESTAO_MANUAL = 'N'
			WHERE SUGESTAO_TIPO = 'R' AND SUGESTAO_ID = :c AND IFNULL(CONCILIADO, 'N') <> 'S'`, { c: Number(codigo) }, t);
		return { antes };
	});
}

module.exports = { listar, ler, tipos, validar, gravar, excluir, ROTULOS };
