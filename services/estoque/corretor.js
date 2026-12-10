const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const movimento = require('./movimento');
const balanco = require('./balanco');
const unidades = require('./unidades');
const { ErroEstoque } = require('./erro');

/*
 * CORRETOR DE ESTOQUE (Compras > Estoque > Corretor de estoque; desktop VENDAS/form_cadastro/u_cadastroCorretorEstoque.pas).
 *
 * Compara, num setor, o saldo do setor (prod_setor.ESTOQUE) com a soma dos movimentos (mvto_produtos) e corrige a
 * divergência por um dos três tipos (corretor_estoque.TIPO_CORRECAO):
 *   E  Considerar o estoque atual   o saldo do setor está certo: grava movimento TIPO 'C' com a diferença (sem mexer no saldo)
 *   M  Considerar a movimentação    a soma dos movimentos está certa: o saldo do setor passa a ser ela (sem movimento)
 *   B  Balanço (só supervisor)      último balanço encerrado do setor + movimento depois dele = saldo correto dos itens
 *                                   contados; o saldo passa a ser esse e o movimento é alinhado como no tipo E, com data
 *                                   do dia anterior ao encerramento do balanço
 *   Z  Sem diferenças               nada a corrigir (o corretor é registrado já encerrado, como o desktop)
 *
 * Todas as quantidades da apuração ficam na unidade da linha do setor (prod_setor.ID_UNID_PROD; sem linha, a unidade
 * padrão de entrada): soma dos movimentos = Σ mvto.QUANTIDADE (unidade base) / fator da unidade do setor — a mesma
 * conversão da rotina única de estoque. O desktop usava sempre a unidade padrão de entrada.
 *
 * Movimentos somados: ENT_SAI E/S, não cancelados, com produto, do setor, exceto TIPO 'I' (diferenças do inventário
 * K280, que não mexem em saldo). O desktop exigia também fator e unidade preenchidos; aqui fator 0 vale 1 e entra.
 * Produtos apurados: os que têm linha no setor ou movimento nele (o desktop só olhava os que tinham movimento, e
 * saldo sem nenhum movimento passava despercebido).
 *
 * Correções do desktop: a soma do movimento depois do balanço ligava a unidade por PADR_SAI = "E" (nunca verdade) e
 * saía sempre zero; o tipo E gravava uma linha de quantidade 0 (ENT_SAI X) para cada produto sem diferença; a
 * "verificação de setor sem produto" criava linhas em todos os setores e apagava linhas de produtos excluídos.
 * Aqui só se gravam os produtos com diferença e nada fora do setor e dos filtros é tocado.
 */

const LIMITE_NA_HORA = 5000;   // até aqui a correção é feita na hora; acima, em segundo plano (sino)
const LIMITE = 50000;          // produtos com diferença por correção (uma transação só)
const TOLERANCIA = 0.000001;   // diferenças menores que isso são zero (o desktop comparava com 6 casas)

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const numero = (v) => Number(v) || 0;
const milhar = (v) => Number(v).toLocaleString('pt-BR');
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const zero = (v) => Math.abs(numero(v)) < TOLERANCIA;
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const TIPOS = { E: 'Considerar o estoque atual', M: 'Considerar a movimentação', B: 'Balanço', Z: 'Sem diferenças' };

/** Movimentos que contam no saldo (alias m). */
const MOVIMENTO_VALIDO = "m.ENT_SAI IN ('E', 'S') AND IFNULL(m.CANCELADA, 'N') <> 'S' AND m.TIPO <> 'I' AND m.PRODUTO > 0";

/** Último balanço encerrado do setor (o desktop só deixava corrigir pelo último). */
async function ultimoBalanco(setor, transaction) {
	const [b] = await consultar(`SELECT CODIGO codigo, DATE_FORMAT(DATA_ABERT, '%Y-%m-%d') data_abertura, DATE_FORMAT(DATA_ENCER, '%Y-%m-%d') data_encerramento,
			TIME_FORMAT(HORA_ENCER, '%H:%i:%s') hora_encerramento, IFNULL(GRUPO, 0) grupo, IFNULL(SUBGRUPO, 0) subgrupo, IFNULL(MARCA, 0) marca,
			(SELECT COUNT(*) FROM ${PRI()}.itens_balanco i WHERE i.BALANCO = b.CODIGO AND i.PRODUTO <> 0) itens
		FROM ${PRI()}.balancos b WHERE b.SITUACAO = 'E' AND b.SETOR = :setor AND b.DATA_ENCER > '1900-01-01'
		ORDER BY b.DATA_ENCER DESC, b.HORA_ENCER DESC, b.CODIGO DESC LIMIT 1`, { setor: numero(setor) }, transaction);
	return b ? { ...b, codigo: numero(b.codigo), grupo: numero(b.grupo), subgrupo: numero(b.subgrupo), marca: numero(b.marca), itens: numero(b.itens) } : null;
}

/** Balanço aberto que alcança o setor, o grupo e a marca (mensagem ou null). */
async function balancoAberto({ setor, grupo, marca }, transaction) {
	// momento no futuro distante: só o balanço aberto conta (o encerrado depois do momento nunca existe)
	return balanco.bloqueio({ setor, grupo, marca, momento: '9999-12-31 00:00:00' }, { transaction });
}

/** Dia anterior a uma data AAAA-MM-DD. */
function diaAnterior(dia) {
	const d = new Date(`${dia}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() - 1);
	return d.toISOString().slice(0, 10);
}

/**
 * Apura as diferenças. p = { tipo, setor, grupo, subgrupo, marca, produtos: [códigos], balanco (de ultimoBalanco) }.
 * Devolve { linhas, resumo } com TODAS as linhas apuradas (com e sem diferença); quem grava usa só as com diferença.
 */
async function apurar(p, { transaction } = {}) {
	const setor = numero(p.setor);
	const b = p.tipo === 'B' ? p.balanco : null;
	const filtros = b ? { grupo: b.grupo, subgrupo: b.subgrupo, marca: b.marca, produtos: [] } : { grupo: numero(p.grupo), subgrupo: numero(p.subgrupo), marca: numero(p.marca), produtos: (p.produtos || []).map(numero).filter(Boolean) };
	const repl = { setor };
	const where = [];
	if (filtros.grupo) { where.push('pr.GRUPO = :grupo'); repl.grupo = filtros.grupo; }
	if (filtros.subgrupo) { where.push('pr.SUBGRUPO = :subgrupo'); repl.subgrupo = filtros.subgrupo; }
	if (filtros.marca) { where.push('pr.MARCA = :marca'); repl.marca = filtros.marca; }
	if (filtros.produtos.length) { where.push('x.PRODUTO IN (:produtos)'); repl.produtos = filtros.produtos; }

	let colunasBalanco = '';
	let joinBalanco = '';
	let uniaoBalanco = '';
	if (b) {
		repl.balanco = b.codigo;
		repl.depois = `${b.data_encerramento} ${b.hora_encerramento}`;
		colunasBalanco = ', ib.DIGIT contado, IF(ib.PRODUTO IS NULL, 0, 1) no_balanco, IFNULL(ma.entradas, 0) entradas_apos, IFNULL(ma.saidas, 0) saidas_apos';
		joinBalanco = `LEFT JOIN ${PRI()}.itens_balanco ib ON ib.BALANCO = :balanco AND ib.PRODUTO = x.PRODUTO AND ib.SETOR = :setor
			LEFT JOIN (SELECT m.PRODUTO, SUM(IF(m.ENT_SAI = 'E', m.QUANTIDADE, 0)) entradas, SUM(IF(m.ENT_SAI = 'S', m.QUANTIDADE, 0)) saidas
				FROM ${PRI()}.mvto_produtos m WHERE m.SETOR = :setor AND ${MOVIMENTO_VALIDO} AND CONCAT(m.DATA_MVTO, ' ', m.HORA_MVTO) > :depois GROUP BY m.PRODUTO) ma ON ma.PRODUTO = x.PRODUTO`;
		uniaoBalanco = `UNION SELECT i.PRODUTO FROM ${PRI()}.itens_balanco i WHERE i.BALANCO = :balanco AND i.SETOR = :setor AND i.PRODUTO > 0`;
	}

	const linhas = await consultar(`SELECT x.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, NULLIF(TRIM(pr.NUM_ORIGINAL), '') referencia,
			IF(pr.ATIVO = 'N', 'N', 'S') ativo, IF(pr.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote, pr.CUSTO_MEDIO custo_medio, pr.ULT_CUSTO ult_custo, pr.INDEXADO indexado,
			IF(ps.CODIGO IS NULL, 0, 1) tem_linha, IFNULL(ps.ESTOQUE, 0) estoque, ps.FATOR_QTDE fator_linha,
			u.CODIGO id_unidade, TRIM(u.SIGLA) sigla, u.ITEM item_unid, u.FATOR_QTDE fator_unidade, u.FATOR_VAL fator_val,
			IFNULL(mv.entradas, 0) entradas, IFNULL(mv.saidas, 0) saidas${colunasBalanco}
		FROM (SELECT ps0.PRODUTO FROM ${PRI()}.prod_setor ps0 WHERE ps0.SETOR = :setor AND ps0.LIG_COD_REFERENCIA = 0 AND ps0.PRODUTO > 0
			UNION SELECT DISTINCT m.PRODUTO FROM ${PRI()}.mvto_produtos m WHERE m.SETOR = :setor AND ${MOVIMENTO_VALIDO} ${uniaoBalanco}) x
		JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = x.PRODUTO
		LEFT JOIN ${PRI()}.prod_setor ps ON ps.SETOR = :setor AND ps.PRODUTO = x.PRODUTO AND ps.LIG_COD_REFERENCIA = 0
		LEFT JOIN ${PUB()}.unid_prod u ON u.CODIGO = COALESCE(ps.ID_UNID_PROD,
			(SELECT ue.CODIGO FROM ${PUB()}.unid_prod ue WHERE ue.PRODUTO = x.PRODUTO AND ue.PADR_ENT = 'S' ORDER BY ue.ITEM LIMIT 1))
		LEFT JOIN (SELECT m.PRODUTO, SUM(IF(m.ENT_SAI = 'E', m.QUANTIDADE, 0)) entradas, SUM(IF(m.ENT_SAI = 'S', m.QUANTIDADE, 0)) saidas
			FROM ${PRI()}.mvto_produtos m WHERE m.SETOR = :setor AND ${MOVIMENTO_VALIDO} GROUP BY m.PRODUTO) mv ON mv.PRODUTO = x.PRODUTO
		${joinBalanco}
		${where.length ? `WHERE ${where.join(' AND ')}` : ''}
		ORDER BY x.PRODUTO`, repl, transaction);

	const saida = linhas.map((l) => {
		const fator = numero(l.fator_unidade) || numero(l.fator_linha) || 1;
		const entradas = n7(numero(l.entradas) / fator);
		const saidas = n7(numero(l.saidas) / fator);
		const saldoMvto = n7(entradas - saidas);
		const estoque = n7(l.estoque);
		const r = {
			produto: numero(l.produto), descricao: l.descricao || `Produto ${l.produto}`, referencia: l.referencia, ativo: l.ativo, controla_lote: l.controla_lote,
			unidade: { id: numero(l.id_unidade), sigla: l.sigla || 'UND', item: numero(l.item_unid), fator, fator_val: numero(l.fator_val) || 1 },
			custo: unidades.custoDoMovimento(l, { indice: p.indice || 1 }),
			entradas, saidas, saldo_mvto: saldoMvto, estoque, tem_linha: !!numero(l.tem_linha),
			estoque_balanco: null, movimento_apos: null, estoque_correto: null,
		};
		let alvo = estoque; // saldo que o setor terá depois da correção (E e B) — no M é a soma dos movimentos
		if (b && numero(l.no_balanco)) {
			r.estoque_balanco = n7(l.contado);
			r.movimento_apos = n7((numero(l.entradas_apos) - numero(l.saidas_apos)) / fator);
			r.estoque_correto = n7(r.estoque_balanco + r.movimento_apos);
			alvo = r.estoque_correto;
		}
		if (p.tipo === 'M') {
			r.novo_saldo = saldoMvto;
			r.muda_saldo = !zero(estoque - saldoMvto);
			r.gera_movimento = false;
			r.diferenca = n7(Math.abs(estoque - saldoMvto));
			r.ent_sai = r.muda_saldo ? (estoque > saldoMvto ? 'E' : 'S') : 'X';
		} else {
			r.novo_saldo = alvo;
			r.muda_saldo = !zero(alvo - estoque);
			r.gera_movimento = !zero(alvo - saldoMvto);
			r.diferenca = r.gera_movimento ? n7(Math.abs(alvo - saldoMvto)) : 0;
			// Só o saldo muda (balanço já igual ao movimento): o sentido é o da mudança do saldo
			r.ent_sai = r.gera_movimento ? (alvo > saldoMvto ? 'E' : 'S') : r.muda_saldo ? (alvo > estoque ? 'E' : 'S') : 'X';
		}
		r.com_diferenca = r.muda_saldo || r.gera_movimento;
		return r;
	});
	const com = saida.filter((r) => r.com_diferenca);
	return {
		linhas: saida,
		resumo: {
			produtos: saida.length, com_diferenca: com.length, entradas: com.filter((r) => r.ent_sai === 'E').length, saidas: com.filter((r) => r.ent_sai === 'S').length,
			mudam_saldo: com.filter((r) => r.muda_saldo).length, geram_movimento: com.filter((r) => r.gera_movimento).length,
			com_lote: com.filter((r) => r.controla_lote === 'S' && r.muda_saldo).length, sem_linha: com.filter((r) => !r.tem_linha).length,
		},
		filtros,
	};
}

/** Impressão digital das diferenças apuradas: a confirmação recusa (409) se o estoque mudou desde a prévia. */
function conferencia(linhas) {
	const texto = linhas.filter((r) => r.com_diferenca)
		.map((r) => `${r.produto}|${r.novo_saldo.toFixed(6)}|${r.ent_sai}|${r.diferenca.toFixed(6)}|${r.muda_saldo ? 1 : 0}`).join(';');
	return crypto.createHash('sha1').update(texto).digest('hex');
}

const hoje = () => {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return { dia: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
};

/**
 * Efetua a correção. dados = { req, tipo, setor: { codigo, nome, filial }, grupo, subgrupo, marca, produtos, balanco,
 * observacao, conferencia (da prévia), indice }.
 * Passos: (1) registra o corretor ABERTO (SITUACAO 'A', gravado antes: enquanto corrige, as outras rotinas que
 * movimentam o estoque recusam, como no desktop); (2) numa transação, trava as linhas do setor, apura de novo, confere
 * com a prévia, aplica pela rotina única e grava corretor_diferenca/corretor_produtos; (3) encerra (SITUACAO 'E').
 * Erro em (2): nada é gravado e o corretor fica com SITUACAO 'R' (erro) e a mensagem na observação.
 */
async function efetuar(dados) {
	const prep = await preparar(dados);
	const aberto = await abrir(prep);
	if (aberto.concluido) return aberto;
	return processar(prep, aberto.codigo);
}

/**
 * Apura de novo fora da transação (para saber o que travar e recusar cedo) e confere com a prévia. Recusa acima de
 * LIMITE produtos com diferença; até LIMITE_NA_HORA a correção é feita na hora, acima disso a rota a manda para
 * segundo plano (abrir + processar depois da resposta).
 */
async function preparar(dados) {
	const { req, setor } = dados;
	const usuario = numero(req.userId);
	const filtros = dados.tipo === 'B'
		? { grupo: dados.balanco.grupo, subgrupo: dados.balanco.subgrupo, marca: dados.balanco.marca, produtos: [] }
		: { grupo: numero(dados.grupo), subgrupo: numero(dados.subgrupo), marca: numero(dados.marca), produtos: (dados.produtos || []).map(numero).filter(Boolean) };
	const params = { ...dados, setor: setor.codigo };
	const antes = await apurar(params);
	const comDif = antes.linhas.filter((r) => r.com_diferenca);
	if (comDif.length > LIMITE) throw new ErroEstoque(422, `Há ${milhar(comDif.length)} produtos com diferença; uma correção aceita até ${milhar(LIMITE)}. Restrinja pelo grupo, subgrupo, marca ou produtos.`);
	if (dados.conferencia && dados.conferencia !== conferencia(antes.linhas)) {
		throw new ErroEstoque(409, 'O estoque do setor mudou desde a verificação das diferenças. Verifique de novo antes de corrigir.');
	}
	const agora = hoje();
	const registro = {
		DATA_ABERT: agora.dia, HORA_ABERT: agora.hora, FILTRO_PRODUTO: filtros.produtos.length === 1 ? filtros.produtos[0] : 0, FILTRO_GRUPO: filtros.grupo,
		FILTRO_SUBGRUPO: filtros.subgrupo, FILTRO_MARCA: filtros.marca, FILTRO_SETOR: setor.codigo, FILTRO_BALANCO: dados.tipo === 'B' ? dados.balanco.codigo : 0,
		RESPONSAVEL: usuario, OBSERVACAO: String(dados.observacao || '').trim().slice(0, 255),
	};
	return { dados, setor, filtros, params, antes, comDif, registro, agora, segundoPlano: comDif.length > LIMITE_NA_HORA };
}

/**
 * Sem diferença: grava o corretor "Z" já encerrado (desktop SalvarCorretorEstoque(0, 'Z', 'A', True)) e devolve
 * concluido. Com diferença: grava o corretor ABERTO (um por vez em toda a empresa, como o desktop) e devolve o código.
 */
async function abrir(prep) {
	const { dados, setor, filtros, antes, comDif, registro, agora } = prep;
	if (!comDif.length) {
		const codigo = await principal.transaction(async (transaction) => {
			const z = { ...registro, TIPO_CORRECAO: 'Z', SITUACAO: 'E', DATA_ENCER: agora.dia, HORA_ENCER: agora.hora, OBSERVACAO: registro.OBSERVACAO || 'Sem diferenças' };
			const cz = Object.keys(z);
			const [id] = await principal.query(`INSERT INTO ${PRI()}.corretor_estoque (${cz.join(', ')}) VALUES (${cz.map((c) => `:${c}`).join(', ')})`, { replacements: z, type: QueryTypes.INSERT, transaction });
			await gravarProdutosFiltro(id, filtros.produtos, transaction);
			return id;
		});
		return { concluido: true, codigo, tipo: 'Z', linhas: [], resumo: antes.resumo };
	}
	const codigo = await principal.transaction(async (transaction) => {
		const [aberto] = await consultar(`SELECT CODIGO FROM ${PRI()}.corretor_estoque WHERE SITUACAO = 'A' LIMIT 1 FOR UPDATE`, {}, transaction);
		if (aberto) throw new ErroEstoque(409, `O corretor de estoque nº ${aberto.CODIGO} está aberto (em processamento). Aguarde ele terminar.`);
		const msg = await balancoAberto({ setor: setor.codigo, grupo: filtros.grupo, marca: filtros.marca }, transaction);
		if (msg) throw new ErroEstoque(409, msg);
		const r = { ...registro, TIPO_CORRECAO: dados.tipo, SITUACAO: 'A' };
		const c = Object.keys(r);
		const [id] = await principal.query(`INSERT INTO ${PRI()}.corretor_estoque (${c.join(', ')}) VALUES (${c.map((x) => `:${x}`).join(', ')})`, { replacements: r, type: QueryTypes.INSERT, transaction });
		return id;
	});
	return { concluido: false, codigo };
}

/** Corrige o corretor aberto por abrir(); com erro, nada fica gravado e o corretor passa a 'R' com o motivo. */
async function processar(prep, codigo) {
	const { dados, setor, filtros, params, comDif, agora } = prep;
	const { req } = dados;
	try {
		const resultado = await principal.transaction(async (transaction) => {
			const opcoes = { transaction, req, documento: { tipo: 'CORRETOR', chave: codigo }, observacao: `corretor de estoque nº ${codigo}` };
			// Casas da quantidade do movimento: DECIMAL_PROD_QTDE da empresa do setor (o desktop usava a do login)
			const casasQtde = await casasDaEmpresa(setor.filial, transaction);
			// (2) trava as linhas em ordem fixa e apura de novo dentro da transação
			await movimento.travarLinhas(comDif.map((r) => ({ produto: r.produto, setor: setor.codigo })), opcoes);
			const agoraApurado = await apurar(params, { transaction });
			const linhas = agoraApurado.linhas.filter((r) => r.com_diferenca);
			if (dados.conferencia && dados.conferencia !== conferencia(agoraApurado.linhas)) {
				throw new ErroEstoque(409, 'O estoque do setor mudou desde a verificação das diferenças. Verifique de novo antes de corrigir.');
			}
			const dataMovimento = dados.tipo === 'B' ? { dia: diaAnterior(dados.balanco.data_encerramento), hora: agora.hora } : agora;
			let item = 0;
			for (const r of linhas) {
				if (r.muda_saldo) await movimento.corrigirSaldoCorretor({ corretor: codigo, produto: r.produto, setor: setor.codigo, saldo: r.novo_saldo }, opcoes);
				if (r.gera_movimento) {
					item += 1;
					await movimento.gravarMovimentoCorretor({
						corretor: codigo, item, produto: r.produto, setor: setor.codigo, entSai: r.ent_sai, quantidade: r.diferenca,
						unidade: r.unidade.sigla, itemUnid: r.unidade.item, fatorQtde: r.unidade.fator, fatorVal: r.unidade.fator_val,
						custoMedio: r.custo.custoMedio, ultCusto: r.custo.ultCusto, dia: dataMovimento.dia, hora: dataMovimento.hora, casasQtde,
					}, opcoes);
				}
			}
			await gravarDiferencas(codigo, setor.codigo, linhas, transaction);
			await gravarProdutosFiltro(codigo, filtros.produtos, transaction);
			const fim = hoje();
			await principal.query(`UPDATE ${PRI()}.corretor_estoque SET SITUACAO = 'E', DATA_ENCER = :dia, HORA_ENCER = :hora WHERE CODIGO = :codigo`,
				{ replacements: { dia: fim.dia, hora: fim.hora, codigo }, transaction });
			return { linhas, resumo: agoraApurado.resumo, movimentos: item };
		});
		return { codigo, tipo: dados.tipo, ...resultado };
	} catch (erro) {
		const motivo = String((erro && erro.message) || 'erro').replace(/<[^>]+>/g, ' ').slice(0, 200);
		await principal.query(`UPDATE ${PRI()}.corretor_estoque SET SITUACAO = 'R', OBSERVACAO = :obs WHERE CODIGO = :codigo AND SITUACAO = 'A'`,
			{ replacements: { obs: `Não concluído: ${motivo}`.slice(0, 255), codigo } }).catch((e) => console.error('[corretor] marcar erro:', e.message));
		throw erro;
	}
}

/** Casas decimais da quantidade da empresa (DECIMAL_PROD_QTDE; sem ela, 7). */
async function casasDaEmpresa(filial, transaction) {
	const [e] = await consultar(`SELECT DECIMAL_PROD_QTDE decimal_prod_qtde FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: numero(filial) }, transaction).catch(() => []);
	return unidades.casasQuantidade({ empresa: e || null });
}

/** corretor_diferenca, no formato do desktop: quantidades na unidade base (× fator da unidade do setor), ESTOQUE na do setor. */
async function gravarDiferencas(codigo, setor, linhas, transaction) {
	const valores = linhas.map((r) => {
		const f = r.unidade.fator;
		return [codigo, r.produto, setor, Math.round(numero(r.custo.custoMedio) * 100) / 100, Math.round(numero(r.custo.ultCusto) * 100) / 100,
			n7(r.entradas * f), n7(r.saidas * f), n7(r.saldo_mvto * f), r.ent_sai, r.estoque, n7(r.diferenca * f),
			r.estoque_correto === null ? n7(r.novo_saldo * f) : n7(r.estoque_correto * f), r.estoque_balanco === null ? 0 : n7(r.estoque_balanco * f)];
	});
	for (let i = 0; i < valores.length; i += 500) {
		const lote = valores.slice(i, i + 500);
		await principal.query(`INSERT INTO ${PRI()}.corretor_diferenca (LIG_ID_CORRETOR, PRODUTO, SETOR, CUSTO_MEDIO, ULT_CUSTO, ENTRADA, SAIDA, SALDO_MVTO, ENTSAI, ESTOQUE, DIFERENCA, ESTOQUE_CORRETO, ESTOQUE_BALANCO)
			VALUES ${lote.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`, { replacements: lote.flat(), transaction });
	}
}

async function gravarProdutosFiltro(codigo, produtos, transaction) {
	const lista = [...new Set(produtos)];
	if (!lista.length) return;
	await principal.query(`INSERT INTO ${PRI()}.corretor_produtos (LIG_ID_CORRETOR, PRODUTO) VALUES ${lista.map(() => '(?, ?)').join(', ')}`,
		{ replacements: lista.flatMap((p) => [codigo, p]), transaction });
}

module.exports = { apurar, efetuar, preparar, abrir, processar, conferencia, ultimoBalanco, balancoAberto, diaAnterior, TIPOS, LIMITE, LIMITE_NA_HORA };
