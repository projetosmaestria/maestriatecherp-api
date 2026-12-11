const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar } = require('../precos/calculo');
const balanco = require('../estoque/balanco_inventario');
const inventarios = require('./inventario');
const custo = require('./inventario_custo');

/*
 * Contábil e Escrita > Inventário > Inventários: inventário a partir de balanços encerrados (desktop VENDAS/BALANCOS.pas,
 * "Criar inventário deste balanço" e "Criar inventário retroativo", que usam _Shared/CadInventario.pas com bBALANCO),
 * sem HTTP. Decisões aprovadas em 10/12/2026 (api/docs/estoque/balanco_inventario_096.md).
 *
 * Regras:
 *   - um ou mais balanços encerrados da mesma empresa (a do setor de cada um); vários do mesmo setor só se não tiverem
 *     produto em comum (setor contado por grupo, por exemplo): o mesmo produto em dois balanços do setor contaria duas
 *     vezes; empresa liberada ao usuário;
 *   - quantidade de cada balanço = a que valeu no encerramento (recontagem quando há, senão a contagem; no balanço
 *     encerrado pelo SAX Web a recontagem guarda a quantidade final), na unidade do setor convertida para a unidade
 *     base (× fator); os balanços somam por produto;
 *   - data final até hoje e até o encerramento mais antigo dos balanços; sugerida = esse encerramento. Data anterior ao
 *     encerramento de um balanço desfaz as notas fiscais do setor dele, só dos produtos do balanço (os itens dele, contados
 *     ou não), entre a data final (exclusive) e o encerramento (inclusive): notas não canceladas, série que gera estoque, CFOP marcado para o inventário, transação que não é
 *     de inventário (T.TIPO <> 'I'), itens TIPO F; entrada subtrai e saída soma (retroativo do desktop, por setor);
 *   - entram só os produtos com quantidade final diferente de zero;
 *   - custo: B = custo do balanço (custo médio do produto gravado na abertura do balanço, já × índice no indexado;
 *     com vários balanços, a média ponderada pela quantidade) ou o
 *     custo fiscal da geração (M médio ou U último custo, services/contabil/inventario_custo.js) até a data final;
 *     sempre × multiplicador;
 *   - os mesmos bloqueios e a mesma transação da geração (services/contabil/inventario.js): grava com SITUACAO X e
 *     CODIGO 0, os itens, e no fim CODIGO = ID e SITUACAO A.
 * Correções do desktop: a empresa não é escolhida (era qualquer uma); vale a recontagem (usava só a contagem); não grava
 * todos os produtos do cadastro com zero; vários setores num inventário só; data sugerida = encerramento (era hoje);
 * tudo numa transação; o retroativo desfaz só as notas do setor do balanço (descontava as de todos os setores).
 */

const MAX_BALANCOS = 50;
const TIPOS_CUSTO = { B: 'Custo do balanço', M: 'Custo médio fiscal', U: 'Último custo fiscal' };
const { ErroInventario, lerNumero, lerData, somarData, dataBr } = inventarios;

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const n = (v) => Number(v) || 0;
const inteiro = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : NaN);
const texto = (v) => String(v ?? '').trim();

/** Lista de códigos de balanço (array ou "12,13"), sem repetição. */
function lerCodigos(valor) {
	const lista = Array.isArray(valor) ? valor : String(valor ?? '').split(',');
	return [...new Set(lista.map((v) => inteiro(v)).filter((v) => v > 0))];
}

/* ------------------------------------------------------------------ regras puras (testadas sem banco) */

/**
 * Quantidade e custo por produto somando os balanços. itens: [{ produto, digit, redigit, custo, fator }] (quantidade na
 * unidade do setor, fator da unidade do setor). Devolve Map produto → { quantidade (base), custo (médio ponderado) }.
 */
function somarBalancos(itens) {
	const mapa = new Map();
	for (const i of itens) {
		const produto = Number(i.produto);
		const fator = n(i.fator) || 1;
		const base = arredondar(balanco._teste.quantidadeFinal(i) * fator, 7);
		const atual = mapa.get(produto) || { quantidade: 0, valor: 0, pesos: 0, custos: [] };
		atual.quantidade = arredondar(atual.quantidade + base, 7);
		atual.valor += Math.abs(base) * n(i.custo);
		atual.pesos += Math.abs(base);
		atual.custos.push(n(i.custo));
		mapa.set(produto, atual);
	}
	const resultado = new Map();
	for (const [produto, a] of mapa) {
		const custoMedio = a.pesos > 0 ? a.valor / a.pesos : a.custos.reduce((s, c) => s + c, 0) / (a.custos.length || 1);
		resultado.set(produto, { quantidade: a.quantidade, custo: arredondar(custoMedio, 7) });
	}
	return resultado;
}

/**
 * Retroativo: desfaz os movimentos (entradas − saídas, na unidade base) do período entre a data final e o encerramento.
 * quantidades: Map produto → { quantidade, custo }; movimentos: Map produto → saldo movimentado (só de produtos do
 * balanço; um que não estiver nas quantidades entra com custo 0). Devolve um Map novo.
 */
function desfazerMovimentos(quantidades, movimentos) {
	const resultado = new Map([...quantidades].map(([p, v]) => [p, { ...v }]));
	for (const [produto, saldo] of movimentos) {
		const atual = resultado.get(produto) || { quantidade: 0, custo: 0 };
		atual.quantidade = arredondar(atual.quantidade - n(saldo), 7);
		resultado.set(produto, atual);
	}
	return resultado;
}

/* ------------------------------------------------------------------ leitura */

/** Balanços pelo código, com a empresa do setor e a data de encerramento. */
async function lerBalancos(codigos, transaction) {
	if (!codigos.length) return [];
	return consultar(`SELECT b.CODIGO codigo, b.SITUACAO situacao, b.SETOR setor, TRIM(s.NOME) setor_nome, s.FILIAL filial,
			IF(b.DATA_ENCER > '1900-01-01', DATE_FORMAT(b.DATA_ENCER, '%Y-%m-%d'), NULL) data_encerramento,
			(SELECT COUNT(*) FROM itens_balanco ib WHERE ib.BALANCO = b.CODIGO AND (ib.DIGIT <> 0 OR ib.REDIGIT <> 0)) contados
		FROM balancos b LEFT JOIN setores s ON s.CODIGO = b.SETOR WHERE b.CODIGO IN (:codigos) ORDER BY b.CODIGO`, { codigos }, transaction);
}

/** GET /contabil_inventario/balancos?filial= — balanços encerrados da empresa (os 200 mais recentes) para escolher. */
async function listarBalancos(req, q = {}) {
	const filial = inteiro(q.filial);
	if (!(filial > 0)) throw new ErroInventario('invalido', 'Escolha a empresa.');
	if (!(await filiais.liberada(req, filial))) throw new ErroInventario('invalido', `A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	const pub = bancoEmpresa.banco('publico');
	const linhas = await consultar(`SELECT b.CODIGO codigo, b.SETOR setor, TRIM(s.NOME) setor_nome,
			DATE_FORMAT(b.DATA_ENCER, '%Y-%m-%d') data_encerramento, TRIM(g.NOME) grupo, TRIM(sg.DESCRICAO) subgrupo, TRIM(m.DESCRICAO) marca,
			(SELECT COUNT(*) FROM itens_balanco ib WHERE ib.BALANCO = b.CODIGO AND (ib.DIGIT <> 0 OR ib.REDIGIT <> 0)) contados
		FROM balancos b JOIN setores s ON s.CODIGO = b.SETOR
		LEFT JOIN ${pub}.cad_pgru g ON g.CODIGO = b.GRUPO
		LEFT JOIN ${pub}.subgrupos sg ON sg.COD_GRUPO = b.GRUPO AND sg.CODIGO = b.SUBGRUPO
		LEFT JOIN ${pub}.cad_pmar m ON m.CODIGO = b.MARCA
		WHERE b.SITUACAO = 'E' AND s.FILIAL = :filial AND b.DATA_ENCER > '1900-01-01'
		ORDER BY b.DATA_ENCER DESC, b.CODIGO DESC LIMIT 200`, { filial });
	return linhas.map((l) => ({ ...l, codigo: Number(l.codigo), setor: Number(l.setor), contados: n(l.contados) }));
}

/**
 * Confere os balanços escolhidos. Devolve { balancos, filial, problemas } (problemas: lista para o 422).
 */
async function conferirBalancos(req, codigos, transaction) {
	const problemas = [];
	if (!codigos.length) return { balancos: [], filial: 0, problemas: ['Escolha ao menos um balanço encerrado.'] };
	if (codigos.length > MAX_BALANCOS) return { balancos: [], filial: 0, problemas: [`Escolha até ${MAX_BALANCOS} balanços por vez.`] };
	const balancos = await lerBalancos(codigos, transaction);
	const achados = new Set(balancos.map((b) => Number(b.codigo)));
	const faltam = codigos.filter((c) => !achados.has(c));
	if (faltam.length) problemas.push(`Balanço(s) ${faltam.join(', ')} não encontrado(s).`);
	const abertos = balancos.filter((b) => b.situacao !== 'E' || !b.data_encerramento).map((b) => b.codigo);
	if (abertos.length) problemas.push(`Só balanço encerrado gera inventário: ${abertos.join(', ')} não está(ão) encerrado(s).`);
	const empresas = [...new Set(balancos.map((b) => Number(b.filial) || 0))];
	if (empresas.includes(0)) problemas.push('Há balanço sem setor de uma empresa: confira o setor do balanço.');
	if (empresas.length > 1) problemas.push(`Os balanços são de empresas diferentes (${empresas.join(', ')}): o inventário é de uma empresa só.`);
	const filial = empresas.length === 1 ? empresas[0] : 0;
	if (filial > 0 && !(await filiais.liberada(req, filial))) {
		// Empresa não liberada: os balanços não são mostrados ao usuário (como a leitura de registro de outra empresa)
		throw new ErroInventario('nao_encontrado', 'Balanço não encontrado.');
	}
	const repetidos = await produtosRepetidos(balancos.map((b) => Number(b.codigo)), transaction);
	if (repetidos.length) {
		const exemplos = repetidos.slice(0, 5).map((r) => `${r.produto} - ${r.descricao || ''} (balanços ${r.balancos})`.replace(' -  (', ' ('));
		problemas.push(`Há produto em mais de um balanço do mesmo setor (${repetidos[0].setor_nome || repetidos[0].setor}), que contaria duas vezes: ${exemplos.join('; ')}${repetidos.length > 5 ? ' e outros' : ''}. Escolha só um desses balanços.`);
	}
	return { balancos, filial, problemas };
}

/** Produtos que estão em mais de um dos balanços escolhidos no mesmo setor (contariam duas vezes). */
async function produtosRepetidos(codigos, transaction) {
	if (codigos.length < 2) return [];
	const pub = bancoEmpresa.banco('publico');
	return consultar(`SELECT r.setor, TRIM(s.NOME) setor_nome, r.produto, TRIM(p.DESCRICAO) descricao, r.balancos FROM (
			SELECT SETOR setor, PRODUTO produto, GROUP_CONCAT(DISTINCT BALANCO ORDER BY BALANCO SEPARATOR ', ') balancos
			FROM itens_balanco WHERE BALANCO IN (:codigos) GROUP BY SETOR, PRODUTO HAVING COUNT(DISTINCT BALANCO) > 1 LIMIT 6) r
		LEFT JOIN setores s ON s.CODIGO = r.setor LEFT JOIN ${pub}.cad_prod p ON p.CODIGO = r.produto`, { codigos }, transaction);
}

const encerramentoMaisAntigo = (balancos) => balancos.map((b) => b.data_encerramento).filter(Boolean).sort()[0] || null;

/** GET /contabil_inventario/balancos/preparar?balancos=12,13&data_final= — o que a tela precisa antes de gerar. */
async function preparar(req, q = {}) {
	const { balancos, filial, problemas } = await conferirBalancos(req, lerCodigos(q.balancos));
	if (problemas.length) throw new ErroInventario('invalido', problemas.join(' '), { erros: problemas });
	const dataMaxima = encerramentoMaisAntigo(balancos);
	const limite = dataMaxima && dataMaxima < hoje() ? dataMaxima : hoje();
	const dataFinal = lerData(q.data_final) || limite;
	const geracao = await inventarios.preparar(req, { filial, data_final: dataFinal });
	const [empresa] = await consultar('SELECT TRIM(NOME_REDUZ) nome FROM empresas WHERE FILIAL = :filial', { filial });
	return {
		filial,
		empresa: empresa ? empresa.nome : '',
		balancos: balancos.map((b) => ({ codigo: Number(b.codigo), setor: Number(b.setor), setor_nome: b.setor_nome, data_encerramento: b.data_encerramento, contados: n(b.contados) })),
		data_sugerida: limite,
		data_maxima: limite,
		retroativo: balancos.some((b) => dataFinal < b.data_encerramento),
		...geracao,
	};
}

/** Lê e valida o corpo; devolve os dados ou lança ErroInventario('invalido') com a lista completa. */
async function validar(req, corpo) {
	const c = corpo || {};
	const { balancos, filial, problemas } = await conferirBalancos(req, lerCodigos(c.balancos));
	const dataMaxima = encerramentoMaisAntigo(balancos);
	const dataFinal = lerData(c.data_final);
	if (!dataFinal) problemas.push('Informe a data final do inventário.');
	else if (dataFinal > hoje()) problemas.push('A data final não pode ser posterior à data de hoje.');
	else if (dataMaxima && dataFinal > dataMaxima) problemas.push(`A data final não pode ser posterior ao encerramento do balanço (${dataBr(dataMaxima)}).`);
	const tipoCusto = String(c.tipo_custo || 'B').toUpperCase();
	if (!TIPOS_CUSTO[tipoCusto]) problemas.push('Escolha o custo: custo do balanço, custo médio fiscal ou último custo fiscal.');
	const multiplicador = texto(c.multiplicador) === '' ? 1 : lerNumero(c.multiplicador);
	if (!(multiplicador > 0)) problemas.push('Informe um multiplicador maior que zero.');
	if (problemas.length) throw new ErroInventario('invalido', problemas.join(' '), { erros: problemas });
	return {
		balancos, filial, dataFinal, tipoCusto, multiplicador,
		dataCadastro: lerData(c.data_cadastro) || hoje(), dataInicialInformada: lerData(c.data_inicial),
	};
}

/** Itens dos balanços (contados ou não: são os produtos do balanço) com o fator da unidade do setor de cada produto. */
async function itensDosBalancos(balancos, transaction) {
	const amb = balanco.ambiente(transaction);
	const itens = [];
	for (const b of balancos) {
		const linhas = await consultar(`SELECT PRODUTO produto, DIGIT digit, REDIGIT redigit, CUSTO custo FROM itens_balanco
			WHERE BALANCO = :balanco`, { balanco: b.codigo }, transaction);
		if (!linhas.length) continue;
		const unids = await balanco.unidadesDoSetor(amb, b.setor, linhas.map((l) => Number(l.produto)));
		for (const l of linhas) itens.push({ ...l, balanco: Number(b.codigo), produto: Number(l.produto), fator: (unids.get(Number(l.produto)) || {}).fator || 1 });
	}
	return itens;
}

/** Saldo movimentado (entradas − saídas; mvto_produtos.QUANTIDADE já está na unidade base) das notas do setor entre a data final (exclusive) e o encerramento. */
async function movimentosDoPeriodo({ filial, setor, de, ate, produtos }, transaction) {
	if (!produtos.length) return new Map();
	const cfops = await custo.cfopsDoInventario(transaction);
	const partes = [];
	if (cfops.E.length) partes.push("(T.ENT_SAI = 'E' AND SUBSTR(M.CFOP, -3) IN (:cfops_e))");
	if (cfops.S.length) partes.push("(T.ENT_SAI = 'S' AND SUBSTR(M.CFOP, -3) IN (:cfops_s))");
	if (!partes.length) return new Map();
	const linhas = await consultar(`SELECT M.PRODUTO produto,
			SUM(IF(T.ENT_SAI = 'E', 1, -1) * M.QUANTIDADE) saldo
		FROM mvto_produtos M
		LEFT JOIN cad_nf N ON N.CODIGO = M.CHAVE_MVTO
		LEFT JOIN series S ON S.CODIGO = N.SERIE
		LEFT JOIN transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
		WHERE N.FILIAL = :filial AND M.SETOR = :setor AND M.PRODUTO IN (:produtos) AND S.GERAR = 'S' AND T.TIPO <> 'I' AND M.TIPO = 'F' AND M.CANCELADA = 'N'
			AND N.DATA_SAIDA_ENTRADA > :de AND N.DATA_SAIDA_ENTRADA <= :ate AND (${partes.join(' OR ')})
		GROUP BY M.PRODUTO`, { filial, setor, de, ate, produtos, cfops_e: cfops.E, cfops_s: cfops.S }, transaction);
	return new Map(linhas.map((l) => [Number(l.produto), n(l.saldo)]));
}

/**
 * POST /contabil_inventario/balancos — gera o inventário a partir dos balanços, numa transação. Devolve o inventário com
 * os totais e o que a geração usou (para o log).
 */
async function gerar(req, corpo) {
	const d = await validar(req, corpo);
	const resultado = await principal.transaction(async (transaction) => {
		const { bloqueios, anterior } = await inventarios.bloqueiosDaGeracao(d.filial, d.dataFinal, transaction, { travar: true });
		if (bloqueios.length) throw new ErroInventario('bloqueado', bloqueios.join(' '), { bloqueios });
		let dataInicial;
		if (anterior && anterior.data_final) dataInicial = somarData(anterior.data_final, { dias: 1 });
		else {
			dataInicial = d.dataInicialInformada;
			if (!dataInicial) throw new ErroInventario('invalido', 'Não há inventário anterior nesta empresa: informe a data inicial do período.', { erros: ['Informe a data inicial.'] });
			if (dataInicial > d.dataFinal) throw new ErroInventario('invalido', 'A data inicial não pode ser posterior à data final.', { erros: ['A data inicial não pode ser posterior à data final.'] });
		}

		const itens = await itensDosBalancos(d.balancos, transaction);
		let quantidades = somarBalancos(itens);
		let notas = 0;
		for (const b of d.balancos.filter((x) => d.dataFinal < x.data_encerramento)) {
			const produtosDoBalanco = itens.filter((i) => i.balanco === Number(b.codigo)).map((i) => i.produto);
			const movs = await movimentosDoPeriodo({ filial: d.filial, setor: b.setor, de: d.dataFinal, ate: b.data_encerramento, produtos: produtosDoBalanco }, transaction);
			notas += movs.size;
			quantidades = desfazerMovimentos(quantidades, movs);
		}
		const produtos = [...quantidades].filter(([, v]) => v.quantidade !== 0).map(([p]) => p).sort((a, b) => a - b);
		if (!produtos.length) throw new ErroInventario('invalido', 'Os balanços escolhidos não têm produto contado com quantidade diferente de zero.', { erros: ['Nenhum produto com quantidade.'] });

		let custos;
		let movimentos = 0;
		if (d.tipoCusto === 'B') {
			custos = new Map(produtos.map((p) => [p, arredondar(n(quantidades.get(p).custo) * d.multiplicador, 7)]));
		} else {
			const r = await custo.custosDosProdutos({
				filial: d.filial, inicio: dataInicial, fim: d.dataFinal, tipoCusto: d.tipoCusto, multiplicador: d.multiplicador,
				anterior: anterior ? anterior.codigo : 0, produtos,
			}, transaction);
			custos = r.custos;
			movimentos = r.movimentos;
		}

		const [id] = await principal.query(`INSERT INTO inventarios (CODIGO, FILIAL, DATA_CADASTRO, DATA_INICIAL, DATA_FINAL, SITUACAO, TIPO_CUSTO_BASE)
			VALUES (0, :filial, :data_cadastro, :data_inicial, :data_final, 'X', :tipo_custo)`, {
			replacements: { filial: d.filial, data_cadastro: d.dataCadastro, data_inicial: dataInicial, data_final: d.dataFinal, tipo_custo: d.tipoCusto === 'U' ? 'U' : 'M' },
			type: QueryTypes.INSERT,
			transaction,
		});
		const novo = Number(id) || 0;
		if (!(novo > 0)) throw new Error('O banco não devolveu o ID do inventário gravado.');
		for (const lote of custo.emLotes(produtos, 500)) {
			await executar(`INSERT INTO itens_inventario (FILIAL, INVENTARIO, PRODUTO, QUANTIDADE, CUSTO_MEDIO, CUSTO_DIGIT)
				VALUES ${lote.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
			lote.flatMap((p) => [d.filial, novo, p, quantidades.get(p).quantidade, n(custos.get(p)), n(custos.get(p))]), transaction);
		}
		await executar("UPDATE inventarios SET SITUACAO = 'A', CODIGO = :id WHERE ID = :id", { id: novo }, transaction);
		return { id: novo, anterior, produtos: produtos.length, notas, movimentos };
	});
	const inv = await inventarios.ler(req, resultado.id);
	return {
		...inv,
		anterior: resultado.anterior,
		geracao: {
			balancos: d.balancos.map((b) => Number(b.codigo)),
			retroativo: d.balancos.some((b) => d.dataFinal < b.data_encerramento),
			tipo_custo: d.tipoCusto, tipo_custo_nome: TIPOS_CUSTO[d.tipoCusto], multiplicador: d.multiplicador,
			produtos: resultado.produtos, produtos_com_nota: resultado.notas, movimentos: resultado.movimentos,
		},
	};
}

module.exports = {
	TIPOS_CUSTO, MAX_BALANCOS, lerCodigos, somarBalancos, desfazerMovimentos, listarBalancos, conferirBalancos, preparar, validar, gerar,
};
