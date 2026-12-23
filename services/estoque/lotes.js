const { ErroEstoque } = require('./erro');

/*
 * LOTES E SÉRIES NA ROTINA ÚNICA DE ESTOQUE. Chamado só por services/estoque/movimento.js (ver "Estoque: gravação só
 * pela rotina única" no CLAUDE.md da API): nenhum outro arquivo grava lotes_series, lote_serie_setor,
 * mvto_lotes_series ou lotes_series_movint (trava: scripts/verificar_lotes.js e test/estoque/lotes_trava.test.js).
 *
 * Regras (desktop: NF.pas, _Shared/forms_cadastro/u_InsereLoteSerie.pas, _Shared/SelectLoteSerie.pas e
 * FuncoesProdutos.pas::AjustEstSetor; decisões de 07/11/2026):
 *   - o lote é exigido em todo movimento E/S de produto com cad_prod.CONTR_LOTE_SERIE = 'S' (o chamador já passa 'X'
 *     quando a transação não movimenta o tipo do produto); o tipo do controle vem de parametros.CONTR_LOTE_SERIE
 *     (L = lote, S = série, A = lote e série). empresas.CONTR_LOTE_SERIE não muda nada, como no desktop;
 *   - fluxo que ainda não informa lotes (mov.lotes ausente) é recusado com 422 "faça pelo SAX desktop";
 *   - a soma dos lotes tem de ser igual à quantidade do movimento (o desktop só registra log: aqui é 422);
 *   - o lote tem de ser do produto; lote repetido na lista é recusado;
 *   - série (S, ou A com série): cada série vale 1; na entrada, série do produto que ainda tem saldo é recusada;
 *   - entrada: lote existente (produto + lote + série, sem diferenciar maiúsculas) é reaproveitado (validade diferente só
 *     gera aviso); lote novo nasce com o fornecedor da nota e a validade, que é obrigatória com
 *     parametros.EXIGIR_PRAZO_VALIDADE_LOTE_MONT = 'S' (lote);
 *   - saída: o lote tem de ter saldo no setor (sempre, independente de "Estoque negativo"); lote vencido só gera aviso;
 *   - quantidade no setor: a do produto (quantidadeNoSetor, fórmula do desktop) repartida entre os lotes na proporção
 *     da quantidade de cada um, para a soma dos lotes do setor andar junto com o saldo do produto.
 */

const numero = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const n = parseFloat(String(v ?? '').replace(',', '.'));
	return Number.isFinite(n) ? n : 0;
};
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => {
	const t = String(v || '').split('T')[0].slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t !== '0000-00-00' && !Number.isNaN(Date.parse(t)) ? t : '';
};
const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const TIPOS = { L: 'lote', S: 'série', A: 'lote e série' };

const FLUXOS = {
	NOTA: 'a nota', LOTE_MONTAGEM: 'o lote de montagem', PPCP: 'a ordem de produção', RETALHO: 'o retalho da produção',
	ACERTO: 'o acerto de estoque', TRANSFERENCIA: 'a transferência entre setores', BALANCO: 'o balanço',
};

/** Tipo do controle (parametros.CONTR_LOTE_SERIE) e exigência de validade, uma vez por transação. */
async function configuracao(amb) {
	if (amb.estado.lotesCfg) return amb.estado.lotesCfg;
	let linha = null;
	try {
		[linha] = await amb.q(`SELECT CONTR_LOTE_SERIE, EXIGIR_PRAZO_VALIDADE_LOTE_MONT FROM ${amb.PRI}.parametros LIMIT 1`);
	} catch (e) {
		[linha] = await amb.q(`SELECT CONTR_LOTE_SERIE FROM ${amb.PRI}.parametros LIMIT 1`).catch(() => []);
	}
	const tipo = String((linha && linha.CONTR_LOTE_SERIE) || 'L').toUpperCase();
	amb.estado.lotesCfg = {
		tipo: TIPOS[tipo] ? tipo : 'L',
		exigirValidade: String((linha && linha.EXIGIR_PRAZO_VALIDADE_LOTE_MONT) || 'N').toUpperCase() === 'S',
	};
	return amb.estado.lotesCfg;
}

/** O produto controla lote/série? (cad_prod.CONTR_LOTE_SERIE = 'S'), com cache na transação. */
async function produtoControla(amb, produto) {
	if (!amb.estado.lotesProdutos) amb.estado.lotesProdutos = new Map();
	if (amb.estado.lotesProdutos.has(produto)) return amb.estado.lotesProdutos.get(produto);
	const [p] = await amb.q(`SELECT CODIGO, CONTR_LOTE_SERIE, TRIM(DESCRICAO) DESCRICAO FROM ${amb.PUB}.cad_prod WHERE CODIGO = :produto`, { produto });
	const r = { controla: !!p && String(p.CONTR_LOTE_SERIE || '').toUpperCase() === 'S', descricao: p ? texto(p.DESCRICAO) : '' };
	amb.estado.lotesProdutos.set(produto, r);
	return r;
}

/** Linha de lote vinda do chamador (camelCase ou snake_case) no formato interno. */
function normalizar(l = {}) {
	return {
		id: parseInt(l.loteSerie ?? l.lote_serie ?? l.lote_serie_id ?? l.codigo ?? 0, 10) || 0,
		lote: texto(l.lote).slice(0, 50),
		serie: texto(l.serie).slice(0, 50),
		validade: dataIso(l.validade ?? l.data_validade ?? l.data_valid),
		fabricacao: dataIso(l.fabricacao ?? l.data_fabricacao ?? l.data_fabric),
		quantidade: arred(l.quantidade),
		producaoId: parseInt(l.producaoId ?? l.producao_id ?? 0, 10) || null,
	};
}

const nomeLote = (l) => [l.lote && `lote ${l.lote}`, l.serie && `série ${l.serie}`].filter(Boolean).join(' / ') || (l.id ? `lote/série ${l.id}` : 'lote/série sem identificação');

/**
 * Confere a distribuição (sem banco): quantidade de cada linha, identificação pelo tipo do controle, série = 1,
 * repetidos e soma = quantidade do movimento. Devolve a lista de problemas (vazia quando está certo).
 *   entSai 'E' exige lote/série digitado ou escolhido; 'S' exige o lote escolhido (código) ou o nome de um existente.
 */
function conferirDistribuicao({ quantidade, lotes, tipo = 'L', rotulo = 'O produto' }) {
	const problemas = [];
	const lista = (lotes || []).map(normalizar);
	if (!lista.length) {
		problemas.push(`${rotulo} controla ${TIPOS[tipo] || 'lote/série'}: informe ${tipo === 'S' ? 'as séries' : 'os lotes'} da quantidade ${qtd(quantidade)}.`);
		return problemas;
	}
	const vistos = new Set();
	lista.forEach((l, i) => {
		const n = `${rotulo}, linha ${i + 1} dos lotes`;
		if (!(l.quantidade > 0)) problemas.push(`${n}: a quantidade deve ser maior que zero.`);
		if (!l.id) {
			if (tipo === 'L' && !l.lote) problemas.push(`${n}: informe o lote.`);
			if (tipo === 'S' && !l.serie) problemas.push(`${n}: informe a série.`);
			if (tipo === 'A' && !l.lote && !l.serie) problemas.push(`${n}: informe o lote ou a série.`);
		}
		if (l.serie && tipo !== 'L' && Math.abs(l.quantidade - 1) > 1e-7) problemas.push(`${n}: cada série vale 1 (série ${l.serie} com ${qtd(l.quantidade)}).`);
		const chave = l.id ? `id:${l.id}` : `t:${l.lote.toLowerCase()}|${l.serie.toLowerCase()}`;
		if (vistos.has(chave)) problemas.push(`${n}: ${nomeLote(l)} informado mais de uma vez.`);
		vistos.add(chave);
	});
	const soma = arred(lista.reduce((s, l) => s + l.quantidade, 0));
	if (Math.abs(soma - arred(quantidade)) > 0.000001) {
		problemas.push(`${rotulo}: a soma dos lotes (${qtd(soma)}) é diferente da quantidade do item (${qtd(quantidade)}).`);
	}
	return problemas;
}

/** Reparte a quantidade do setor (a do produto) entre os lotes, na proporção de cada um; a última fica com o resto. */
function repartir(quantidadeSetor, lotes, quantidade) {
	const total = numero(quantidade) || lotes.reduce((s, l) => s + numero(l.quantidade), 0) || 1;
	let usado = 0;
	return lotes.map((l, i) => {
		const parte = i === lotes.length - 1 ? arred(numero(quantidadeSetor) - usado) : arred((numero(quantidadeSetor) * numero(l.quantidade)) / total);
		usado = arred(usado + parte);
		return parte;
	});
}

function auditarLoteNovo(amb, opcoes, registro) {
	const req = opcoes.req;
	if (!req || typeof amb.transaction.afterCommit !== 'function') return;
	amb.transaction.afterCommit(() => {
		const auditoria = require('../../utils/auditoria');
		return auditoria.registrar(req, {
			tabela: 'lotes_series', entidade: 'Lote/série', registroId: registro.codigo, acao: 'I',
			rotulos: { produto: 'Produto', lote: 'Lote', serie: 'Série', fornecedor: 'Fornecedor', fabricacao: 'Fabricação', validade: 'Validade', origem: 'Origem' },
			depois: registro.dados, descricao: `${nomeLote(registro.dados)} do produto ${registro.dados.produto}`,
		}).catch((erro) => console.error('[estoque] auditoria do lote novo:', erro.message));
	});
}

/** Lote do produto pelo código ou pelo nome (produto + lote + série); null quando não existe. */
async function localizar(amb, produto, l) {
	if (l.id) {
		const [r] = await amb.q(`SELECT CODIGO, PRODUTO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE, DATA_VALID, ATIVO FROM ${amb.PUB}.lotes_series WHERE CODIGO = :id`, { id: l.id });
		return r || null;
	}
	const [r] = await amb.q(`SELECT CODIGO, PRODUTO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE, DATA_VALID, ATIVO FROM ${amb.PUB}.lotes_series
		WHERE PRODUTO = :produto AND LOTE = :lote AND SERIE = :serie ORDER BY CODIGO LIMIT 1`, { produto, lote: l.lote, serie: l.serie });
	return r || null;
}

const validadeDe = (r) => {
	const v = r && r.DATA_VALID;
	if (!v) return '';
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	return dataIso(v);
};

/**
 * Valida e resolve os lotes de um movimento E/S. Chamado só pela rotina (movimento.js), já com a linha do setor travada
 * e a quantidade do setor calculada. Devolve null quando o produto não controla lote e nenhum lote veio; senão
 * { lotes: [{ loteSerie, quantidade, quantidadeSetor (positiva), producaoId, lote, serie, validade }], avisos: [] }.
 * Lança ErroEstoque 422 com todos os problemas encontrados.
 */
async function preparar(amb, { mov, entSai, produto, setor, quantidadeSetor, opcoes = {} }) {
	const temLista = Array.isArray(mov.lotes);
	const ctrl = await produtoControla(amb, produto);
	const rotulo = `O produto ${produto}${ctrl.descricao ? ` - ${ctrl.descricao}` : ''}`;
	if (!ctrl.controla) {
		if (temLista && mov.lotes.length) {
			throw new ErroEstoque(422, `${rotulo} não controla lote/série (Cadastro de produtos > Estoque > Controla lote/série): retire os lotes do item.`, [{ produto, setor, motivo: 'produto sem controle de lote' }]);
		}
		return null;
	}
	if (!temLista) {
		const doc = mov.documento || opcoes.documento || {};
		const fluxo = FLUXOS[String(doc.tipo || '').toUpperCase()] || opcoes.fluxo || 'esta operação';
		throw new ErroEstoque(422, `${rotulo} controla lote/série e ${fluxo} do MaestriaTech ainda não informa os lotes: faça pelo MaestriaTech desktop.`, [{ produto, setor, motivo: 'lote/série não informado' }]);
	}
	const cfg = await configuracao(amb);
	const problemas = conferirDistribuicao({ quantidade: mov.quantidade, lotes: mov.lotes, tipo: cfg.tipo, rotulo });
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((p) => ({ produto, setor, motivo: p })));

	const lista = mov.lotes.map(normalizar);
	const avisos = [];
	const resolvidos = [];
	const hojeIso = hoje();
	for (const l of lista) {
		let r = await localizar(amb, produto, l);
		if (r && Number(r.PRODUTO) !== Number(produto)) problemas.push(`${rotulo}: o ${nomeLote(l)} é do produto ${r.PRODUTO}, não deste.`);
		if (entSai === 'S' || l.id) {
			if (!r) { problemas.push(`${rotulo}: o ${nomeLote(l)} não existe${entSai === 'S' ? ' (na saída escolha um lote com saldo)' : ''}.`); continue; }
		}
		if (entSai === 'E' && r && l.validade && validadeDe(r) && validadeDe(r) !== l.validade) {
			avisos.push(`${rotulo}: o ${nomeLote({ lote: r.LOTE, serie: r.SERIE })} já está cadastrado com validade ${dataBr(validadeDe(r))}; a validade informada (${dataBr(l.validade)}) não altera o cadastro.`);
		}
		if (entSai === 'E' && !r) {
			if (cfg.exigirValidade && cfg.tipo !== 'S' && l.lote && !l.validade) {
				problemas.push(`${rotulo}: informe a validade do lote ${l.lote} (Parâmetros > Parâmetros do sistema > Exigir prazo de validade do lote).`);
				continue;
			}
			if (problemas.length) continue;
			const fornecedor = parseInt(mov.fornecedor ?? opcoes.fornecedor ?? 0, 10) || 0;
			// Idempotente: lote igual criado por outra gravação ao mesmo tempo é reaproveitado (chave única PRODUTO, LOTE, SERIE)
			const id = await amb.inserir(`INSERT INTO ${amb.PUB}.lotes_series (PRODUTO, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ATIVO)
				VALUES (:produto, :lote, :serie, :fornecedor, :fabric, :valid, 'S') ON DUPLICATE KEY UPDATE CODIGO = LAST_INSERT_ID(CODIGO)`, {
				produto, lote: l.lote, serie: l.serie, fornecedor, fabric: l.fabricacao || '0000-00-00', valid: l.validade || '0000-00-00',
			});
			r = { CODIGO: id, PRODUTO: produto, LOTE: l.lote, SERIE: l.serie, DATA_VALID: l.validade || null, ATIVO: 'S', novo: true };
			auditarLoteNovo(amb, opcoes, { codigo: id, dados: { produto, lote: l.lote, serie: l.serie, fornecedor, fabricacao: l.fabricacao, validade: l.validade, origem: (mov.documento && mov.documento.tipo) || '' } });
		}
		if (!r) continue;
		const validade = validadeDe(r);
		if (entSai === 'S' && validade && validade < hojeIso) avisos.push(`${rotulo}: o ${nomeLote({ lote: r.LOTE, serie: r.SERIE })} venceu em ${dataBr(validade)}.`);
		resolvidos.push({ loteSerie: Number(r.CODIGO), quantidade: l.quantidade, producaoId: l.producaoId, lote: texto(r.LOTE), serie: texto(r.SERIE), validade, novo: !!r.novo });
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((p) => ({ produto, setor, motivo: p })));

	// Mesmo lote escolhido pelo código e pelo nome
	const ids = resolvidos.map((r) => r.loteSerie);
	if (new Set(ids).size !== ids.length) throw new ErroEstoque(422, `${rotulo}: o mesmo lote/série foi informado mais de uma vez.`, [{ produto, setor, motivo: 'lote repetido' }]);

	const partes = repartir(quantidadeSetor, resolvidos, mov.quantidade);
	resolvidos.forEach((r, i) => { r.quantidadeSetor = partes[i]; });

	// Série na entrada: a mesma série do produto não pode ter saldo (em nenhum setor)
	if (entSai === 'E') {
		const series = resolvidos.filter((r) => r.serie && !r.novo);
		if (series.length) {
			const saldos = await amb.q(`SELECT ls.CODIGO, TRIM(ls.SERIE) SERIE, SUM(lss.ESTOQUE) saldo FROM ${amb.PUB}.lotes_series ls
				JOIN ${amb.PRI}.lote_serie_setor lss ON lss.LOTE_SERIE = ls.CODIGO
				WHERE ls.PRODUTO = :produto AND ls.SERIE IN (:series) AND ls.SERIE <> '' GROUP BY ls.CODIGO, ls.SERIE HAVING SUM(lss.ESTOQUE) > 0`,
			{ produto, series: series.map((s) => s.serie) });
			for (const s of saldos) problemas.push(`${rotulo}: a série ${s.SERIE} já está cadastrada e tem saldo ${qtd(s.saldo)}; uma série não entra duas vezes.`);
		}
	}

	// Saída: saldo de cada lote no setor (sempre; o estorno não passa por aqui)
	if (entSai === 'S' && !mov.ignorarSaldoLote) {
		const linhas = await amb.q(`SELECT LOTE_SERIE, ESTOQUE FROM ${amb.PRI}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN (:ids) FOR UPDATE`, { setor, ids });
		const saldo = new Map(linhas.map((x) => [Number(x.LOTE_SERIE), numero(x.ESTOQUE)]));
		for (const r of resolvidos) {
			const tem = saldo.get(r.loteSerie) || 0;
			if (r.quantidadeSetor - tem > 0.0000001) {
				problemas.push(`${rotulo}: o ${nomeLote(r)} tem saldo ${qtd(tem)} no setor ${setor} e a saída é de ${qtd(r.quantidadeSetor)}.`);
			}
		}
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((p) => ({ produto, setor, motivo: p })));
	return { lotes: resolvidos, avisos };
}

/**
 * Lotes/séries escolhidos numa requisição ou transferência entre setores (movinterno). Como o desktop
 * (CadTransferenciaEntreSetores.pas 300-335): a escolha é gravada em lotes_series_movint ao criar e só é aplicada ao
 * efetuar (TransferenciaEntreSetores.pas 500-560 e Requisicoes.pas lêem lotes_series_movint e chamam o AjustEstSetor com
 * saída na origem e entrada no destino). Aqui nada muda de saldo: valida como uma saída do setor de origem (lote do
 * produto, soma = quantidade do item, saldo do lote na origem, série = 1; vencido só gera aviso) e grava a reserva.
 * Chamado só por movimento.js (reservarLotesMovint). itens: [{ produto, quantidade, lotes }].
 * Devolve { avisos, lotes: [{ produto, lote_serie, lote, serie, quantidade }] }.
 */
async function reservarMovint(amb, { codigo, origem, itens = [], opcoes = {} }) {
	codigo = parseInt(codigo, 10) || 0;
	origem = parseInt(origem, 10) || 0;
	if (!codigo) throw new Error('reservarMovint: informe o código da movimentação interna.');
	const problemas = [];
	const avisos = [];
	const gravar = [];
	for (const it of itens) {
		const produto = parseInt(it.produto, 10) || 0;
		if (!produto) continue;
		const lotes = Array.isArray(it.lotes) ? it.lotes : [];
		const ctrl = await produtoControla(amb, produto);
		if (!ctrl.controla) {
			if (lotes.length) problemas.push(`O produto ${produto}${ctrl.descricao ? ` - ${ctrl.descricao}` : ''} não controla lote/série (Cadastro de produtos > Estoque > Controla lote/série): retire os lotes do item.`);
			continue;
		}
		if (!origem) { problemas.push(`O produto ${produto}${ctrl.descricao ? ` - ${ctrl.descricao}` : ''} controla lote/série: informe o setor de origem para escolher os lotes.`); continue; }
		try {
			// Quantidade do item na origem sem conversão de unidade, como a escolha do desktop (SelectLoteSerie limita
			// a quantidade de cada lote ao saldo dele no setor); a conversão pelo fator é feita ao efetuar
			const r = await preparar(amb, {
				mov: { quantidade: numero(it.quantidade), lotes, documento: { tipo: 'TRANSFERENCIA' } },
				entSai: 'S', produto, setor: origem, quantidadeSetor: numero(it.quantidade), opcoes,
			});
			avisos.push(...r.avisos);
			for (const l of r.lotes) gravar.push({ produto, lote_serie: l.loteSerie, lote: l.lote, serie: l.serie, quantidade: l.quantidade });
		} catch (erro) {
			if (!(erro instanceof ErroEstoque)) throw erro;
			problemas.push(erro.message);
		}
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));

	// Regrava a escolha inteira (o desktop apaga e grava de novo ao alterar a transferência)
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_movint WHERE CODIGO = :codigo`, { codigo });
	for (const g of gravar) {
		await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_movint (CODIGO, PRODUTO, LOTE_SERIE, QUANTIDADE, SINCRONIZADO)
			VALUES (:codigo, :produto, :lote, :quantidade, 0)`, { codigo, produto: g.produto, lote: g.lote_serie, quantidade: arred(g.quantidade) });
	}
	return { avisos, lotes: gravar };
}

/** Apaga a escolha de lotes de uma requisição/transferência (exclusão da movimentação interna ainda não efetuada). */
async function apagarMovint(amb, codigo) {
	codigo = parseInt(codigo, 10) || 0;
	if (!codigo) return 0;
	const [r] = await amb.seq.query(`DELETE FROM ${amb.PRI}.lotes_series_movint WHERE CODIGO = :codigo`, { replacements: { codigo }, transaction: amb.transaction });
	return r && r.affectedRows !== undefined ? r.affectedRows : 0;
}

/* ------------------------------------------------------------------------------------------------------------------
 * ETAPA 5 (PPCP, lote de montagem e pedido de compra): reservas e vínculos de lote por documento. Só a rotina
 * (movimento.js) chama; a trava (scripts/verificar_lotes.js) recusa gravação dessas tabelas em outro arquivo.
 * ------------------------------------------------------------------------------------------------------------------ */

/**
 * Separação de lotes do pedido de venda/OP (lotes_series_orca): apagada no encerramento da OP (LIG_ID_PRODUCAO) e no
 * estorno do pedido de venda para orçamento (ORCAMENTO), como o desktop (u_dm_ordem_producao.informarLoteSerieProducao
 * e ORCAMENTOS.pas btnEstornarClick).
 */
async function apagarReservaOrca(amb, { orcamento = 0, producao = 0 } = {}) {
	orcamento = parseInt(orcamento, 10) || 0;
	producao = parseInt(producao, 10) || 0;
	if (!orcamento && !producao) return 0;
	const [r] = await amb.seq.query(`DELETE FROM ${amb.PRI}.lotes_series_orca WHERE ${orcamento ? 'ORCAMENTO = :orcamento' : 'LIG_ID_PRODUCAO = :producao'}`,
		{ replacements: { orcamento, producao }, transaction: amb.transaction });
	return r && r.affectedRows !== undefined ? r.affectedRows : 0;
}

/**
 * Lotes do ajuste de empenho da OP (lotes_series_empenho: TIPO 1 utilizado, 2 perdido; ITEM = ajuste_empenho.ITEM com
 * 3 dígitos; QTDE_SEPARADA 0), como o desktop (u_SelectLoteSerieApontamento.pas apaga e regrava os lotes do item). Os
 * lotes já vêm conferidos pelo serviço do ajuste (services/ppcp/ajuste_empenho.js: saldo no setor e soma igual ao
 * utilizado + perdido). Não mexe em saldo: quem baixa é o encerramento da OP. Sem `lotes`, só apaga os do item.
 */
async function gravarEmpenho(amb, { producao, item, lotes = [] }) {
	producao = parseInt(producao, 10) || 0;
	item = parseInt(item, 10) || 0;
	if (!producao || !item) throw new Error('gravarEmpenho: informe a ordem de produção e o item.');
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_empenho WHERE LIG_ID_PRODUCAO = :producao AND TRIM(ITEM) + 0 = :item`, { producao, item });
	let sequencia = 0;
	for (const l of lotes || []) {
		sequencia += 1;
		await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_empenho (LIG_ID_PRODUCAO, ITEM, SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_UTILIZADO, QTDE_DIFERENCA, TIPO)
			VALUES (:producao, :item, :sequencia, :lote, 0, :quantidade, 0, :tipo)`, {
			producao, item: String(item).padStart(3, '0'), sequencia, lote: parseInt(l.lote_serie ?? l.lote_serie_id, 10) || 0, quantidade: arred(l.quantidade), tipo: l.tipo === 'P' ? 2 : 1,
		});
	}
	return sequencia;
}

/**
 * Lotes do pedido de compra (lotes_series_comp e lotes_series_ped_fatur), como o desktop (ORCA_PED_COMPRA.pas):
 *   'baixar' / 'alterar' (Baixar1Click 6236-6305, CadOrdemCompras.btnGravarClick 2113-2134): os lotes/séries criados
 *       na separação do pedido, sem movimento (QTDE_MOV <= 0) e sem linha de estoque nos setores, saem do cadastro;
 *       a separação de lotes do pedido é apagada;
 *   'reabrir' (ReabrirPedidos1Click 5258-5322): QTDE_MOV volta a 0, saem as linhas sem separado nem movimento e o
 *       vínculo com os faturamentos (lotes_series_ped_fatur, compra).
 * Cancelar o pedido não mexe nos lotes (Cancelar1Click): a reserva deixa de contar pela situação do pedido.
 */
async function lotesPedidoCompra(amb, { ordem, acao }) {
	ordem = parseInt(ordem, 10) || 0;
	if (!ordem) throw new Error('lotesPedidoCompra: informe o pedido de compra.');
	const exec = async (sql) => {
		const [r] = await amb.seq.query(sql, { replacements: { ordem }, transaction: amb.transaction });
		return r && r.affectedRows !== undefined ? r.affectedRows : 0;
	};
	if (acao === 'baixar' || acao === 'alterar') {
		const lotes = await exec(`DELETE FROM ${amb.PUB}.lotes_series
			WHERE CODIGO NOT IN (SELECT LOTE_SERIE FROM ${amb.PRI}.lote_serie_setor
				WHERE LOTE_SERIE IN (SELECT LOTE_SERIE FROM ${amb.PRI}.lotes_series_comp WHERE ORDEM = :ordem AND QTDE_MOV <= 0))
			AND CODIGO IN (SELECT LOTE_SERIE FROM ${amb.PRI}.lotes_series_comp WHERE ORDEM = :ordem AND QTDE_MOV <= 0)`);
		const separacao = await exec(`DELETE FROM ${amb.PRI}.lotes_series_comp WHERE ORDEM = :ordem`);
		return { lotes, separacao };
	}
	if (acao === 'reabrir') {
		await exec(`UPDATE ${amb.PRI}.lotes_series_comp SET QTDE_MOV = 0 WHERE ORDEM = :ordem`);
		const separacao = await exec(`DELETE FROM ${amb.PRI}.lotes_series_comp WHERE QTDE_MOV <= 0 AND QTDE_SEPARADA <= 0 AND ORDEM = :ordem`);
		const faturamentos = await exec(`DELETE FROM ${amb.PRI}.lotes_series_ped_fatur WHERE COMP_VEND = 'C' AND PEDIDO = :ordem`);
		return { separacao, faturamentos };
	}
	throw new Error(`lotesPedidoCompra: ação inválida (${acao}).`);
}

/**
 * Lote de montagem finalizado (BaixaProducao.pas, BaixarAntigo): grava os lotes usados de cada componente em
 * lotes_series_comp_lote (QTDE_MONTADA; o separado zera, 386-392) e os lotes do produto montado em lotes_series_lote
 * (LOTE, ITEM do pro_lote, LOTE_SERIE, QTDE_MONTADA, 663-734). O saldo dos lotes já foi movimentado pela rotina.
 *   componentes: [{ item, seq, lotes: [{ lote_serie, quantidade }] }], acabados: [{ item, lotes }]
 */
async function concluirMontagem(amb, { lote, componentes = [], acabados = [] }) {
	lote = parseInt(lote, 10) || 0;
	if (!lote) throw new Error('concluirMontagem: informe o lote de montagem.');
	const exec = (sql, r) => amb.exec(sql, { lote, ...r });
	for (const c of componentes) {
		const item = parseInt(c.item, 10) || 0;
		const seq = parseInt(c.seq, 10) || 0;
		for (const l of c.lotes || []) {
			const id = numero(l.lote_serie ?? l.loteSerie);
			if (!id) continue;
			await exec(`INSERT INTO ${amb.PRI}.lotes_series_comp_lote (LOTE, ITEM, SEQ, LOTE_SERIE, QTDE_SEPARADA, QTDE_MONTADA)
				VALUES (:lote, :item, :seq, :id, 0, :qtd) ON DUPLICATE KEY UPDATE QTDE_MONTADA = COALESCE(QTDE_MONTADA, 0) + VALUES(QTDE_MONTADA), QTDE_SEPARADA = 0`,
			{ item, seq, id, qtd: arred(l.quantidade) });
		}
		await exec(`UPDATE ${amb.PRI}.lotes_series_comp_lote SET QTDE_SEPARADA = 0 WHERE LOTE = :lote AND ITEM = :item AND SEQ = :seq`, { item, seq });
	}
	for (const a of acabados) {
		const item = parseInt(a.item, 10) || 0;
		for (const l of a.lotes || []) {
			const id = numero(l.lote_serie ?? l.loteSerie);
			if (!id) continue;
			await exec(`INSERT INTO ${amb.PRI}.lotes_series_lote (LOTE, ITEM, LOTE_SERIE, QTDE_MONTADA) VALUES (:lote, :item, :id, :qtd)
				ON DUPLICATE KEY UPDATE QTDE_MONTADA = COALESCE(QTDE_MONTADA, 0) + VALUES(QTDE_MONTADA)`, { item, id, qtd: arred(l.quantidade) });
		}
	}
}

/**
 * Estorno da montagem de um item do lote (services/estoque/montagem.js, estornarItem): desfaz em
 * lotes_series_comp_lote e lotes_series_lote o que concluirMontagem somou (QTDE_MONTADA − quantidade; a linha que fica
 * sem nada separado nem montado sai). O saldo dos lotes é devolvido pelo estorno dos movimentos (rotina).
 *   componentes: [{ item, seq, lotes: [{ lote_serie, quantidade }] }], acabados: [{ item, lotes }]
 */
async function estornarMontagem(amb, { lote, componentes = [], acabados = [] }) {
	lote = parseInt(lote, 10) || 0;
	if (!lote) throw new Error('estornarMontagem: informe o lote de montagem.');
	const exec = (sql, r) => amb.exec(sql, { lote, ...r });
	for (const c of componentes) {
		const item = parseInt(c.item, 10) || 0;
		const seq = parseInt(c.seq, 10) || 0;
		for (const l of c.lotes || []) {
			const id = numero(l.lote_serie ?? l.loteSerie);
			if (!id) continue;
			await exec(`UPDATE ${amb.PRI}.lotes_series_comp_lote SET QTDE_MONTADA = GREATEST(COALESCE(QTDE_MONTADA, 0) - :qtd, 0)
				WHERE LOTE = :lote AND ITEM = :item AND SEQ = :seq AND LOTE_SERIE = :id`, { item, seq, id, qtd: arred(l.quantidade) });
		}
		await exec(`DELETE FROM ${amb.PRI}.lotes_series_comp_lote WHERE LOTE = :lote AND ITEM = :item AND SEQ = :seq
			AND COALESCE(QTDE_MONTADA, 0) <= 0.0000001 AND COALESCE(QTDE_SEPARADA, 0) <= 0.0000001`, { item, seq });
	}
	for (const a of acabados) {
		const item = parseInt(a.item, 10) || 0;
		for (const l of a.lotes || []) {
			const id = numero(l.lote_serie ?? l.loteSerie);
			if (!id) continue;
			await exec(`UPDATE ${amb.PRI}.lotes_series_lote SET QTDE_MONTADA = GREATEST(COALESCE(QTDE_MONTADA, 0) - :qtd, 0)
				WHERE LOTE = :lote AND ITEM = :item AND LOTE_SERIE = :id`, { item, id, qtd: arred(l.quantidade) });
		}
		await exec(`DELETE FROM ${amb.PRI}.lotes_series_lote WHERE LOTE = :lote AND ITEM = :item AND COALESCE(QTDE_MONTADA, 0) <= 0.0000001`, { item });
	}
}

/**
 * Exclusão do lote de montagem (u_consultaLoteMontagem.pas btnExcluirClick) ou de um item dele (CadLote.pas): apaga os
 * lotes/séries do produto montado (lotes_series_lote) e os separados/montados da composição (lotes_series_comp_lote).
 * Só para lote sem produção (quem chama confere); não mexe em saldo.
 */
async function apagarMontagem(amb, { lote, item = 0 }) {
	lote = parseInt(lote, 10) || 0;
	item = parseInt(item, 10) || 0;
	if (!lote) throw new Error('apagarMontagem: informe o lote de montagem.');
	const filtro = item ? ' AND ITEM = :item' : '';
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_comp_lote WHERE LOTE = :lote${filtro}`, { lote, item });
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_lote WHERE LOTE = :lote${filtro}`, { lote, item });
}

/**
 * Reserva dos lotes pelos pedidos de venda, como o desktop (uEstoqueReal.funLoteSerieVenda): soma do separado
 * (lotes_series_orca.QTDE_SEPARADA) dos pedidos em aberto (cad_orca.SITUACAO AI, AP ou FP) do setor, com o tipo B
 * (devolução) negativo. Sem o pedido informado (o que está sendo separado não conta contra ele mesmo).
 * Só leitura: também usado pela consulta de saldos (lotes_consultas.js) para mostrar o disponível na separação.
 */
function sqlReservaPedidos(PRI) {
	return `SELECT LSO.LOTE_SERIE AS lote_serie, SUM(LSO.QTDE_SEPARADA * IF(CO.TIPO = 'B', -1, 1)) AS reservado
		FROM ${PRI}.lotes_series_orca LSO JOIN ${PRI}.cad_orca CO ON CO.CODIGO = LSO.ORCAMENTO
		WHERE CO.SITUACAO IN ('AI', 'AP', 'FP') AND CO.SETOR = :setor AND LSO.ORCAMENTO <> :orcamento AND LSO.LOTE_SERIE IN (:ids)
		GROUP BY LSO.LOTE_SERIE`;
}

/**
 * Reserva dos lotes pelas ordens de produção abertas (PPCP > Ordens de produção > Separar estoque, 424.05): soma do
 * separado (lotes_series_orca com LIG_ID_PRODUCAO; SEQUENCIA = ajuste_empenho.ITEM) dos componentes que saem do setor.
 * O desktop grava a mesma separação, mas não a desconta de ninguém (decisão 6 de 22/12/2026,
 * docs/ppcp_op/separacao_estoque.md). `:producao` é a ordem que está consultando: com `:item` >= 0 só o item dela fica
 * de fora (o separado para outro item da mesma ordem conta em `reservado`); com `:item` = -1, a ordem inteira.
 * `outras` soma só as outras ordens e `ordens` traz os códigos delas. Só leitura.
 */
function sqlReservaProducoes(PRI, PROD) {
	return `SELECT LSO.LOTE_SERIE AS lote_serie, SUM(LSO.QTDE_SEPARADA) AS reservado,
			SUM(IF(LSO.LIG_ID_PRODUCAO = :producao, 0, LSO.QTDE_SEPARADA)) AS outras,
			GROUP_CONCAT(DISTINCT NULLIF(LSO.LIG_ID_PRODUCAO, :producao) ORDER BY LSO.LIG_ID_PRODUCAO) AS ordens
		FROM ${PRI}.lotes_series_orca LSO JOIN ${PROD}.producoes OP ON OP.CODIGO = LSO.LIG_ID_PRODUCAO
		WHERE LSO.LOTE_SERIE IN (:ids) AND LSO.QTDE_SEPARADA > 0 AND OP.SITUACAO = 'A'
			AND NOT (LSO.LIG_ID_PRODUCAO = :producao AND (:item < 0 OR LSO.SEQUENCIA = :item))
			AND EXISTS (SELECT 1 FROM ${PROD}.ajuste_empenho AE WHERE AE.PRODUCAO = LSO.LIG_ID_PRODUCAO AND AE.ITEM = LSO.SEQUENCIA AND AE.SETOR = :setor)
		GROUP BY LSO.LOTE_SERIE`;
}

/**
 * Separação de estoque da ordem de produção (lotes_series_orca com LIG_ID_PRODUCAO, ORCAMENTO 0 e SEQUENCIA = item do
 * empenho, como u_separacaoestoqueppcp.pas), chamada por services/ppcp/separacao_estoque.js, que já conferiu a ordem, o
 * setor de cada componente e o limite da quantidade prevista. Aqui: lote existente e do produto, sem repetição, série = 1
 * e disponível = saldo no setor (linha travada) menos o separado em pedidos e em outras ordens. Não mexe em saldo.
 * itens: [{ item, produto, setor, lotes: [{ loteSerie, quantidade }] }] — a separação COMPLETA da ordem (substitui a
 * anterior); item sem lotes fica sem separação. Devolve { avisos, lotes }.
 */
async function reservarProducao(amb, { producao, itens = [] }) {
	producao = parseInt(producao, 10) || 0;
	if (!producao) throw new Error('reservarProducao: informe a ordem de produção.');
	const cfg = await configuracao(amb);
	const problemas = [];
	const avisos = [];
	const gravar = [];
	const hojeIso = hoje();
	for (const it of itens) {
		const produto = parseInt(it.produto, 10) || 0;
		const setor = parseInt(it.setor, 10) || 0;
		const lotes = Array.isArray(it.lotes) ? it.lotes : [];
		if (!produto || !lotes.length) continue;
		const ctrl = await produtoControla(amb, produto);
		const rotulo = `O produto ${produto}${ctrl.descricao ? ` - ${ctrl.descricao}` : ''}`;
		if (!ctrl.controla) { problemas.push(`${rotulo} não controla lote/série: não há o que separar.`); continue; }
		// A separação pode ser parcial: a soma conferida é a dos próprios lotes
		const soma = arred(lotes.map(normalizar).reduce((s, l) => s + l.quantidade, 0));
		const erros = conferirDistribuicao({ quantidade: soma, lotes, tipo: cfg.tipo, rotulo });
		if (erros.length) { problemas.push(...erros); continue; }
		for (const l of lotes.map(normalizar)) {
			const r = await localizar(amb, produto, l);
			if (!r) { problemas.push(`${rotulo}: o ${nomeLote(l)} não existe (escolha um lote com saldo no setor).`); continue; }
			if (Number(r.PRODUTO) !== produto) { problemas.push(`${rotulo}: o ${nomeLote(l)} é do produto ${r.PRODUTO}, não deste.`); continue; }
			const validade = validadeDe(r);
			if (validade && validade < hojeIso) avisos.push(`${rotulo}: o ${nomeLote({ lote: r.LOTE, serie: r.SERIE })} venceu em ${dataBr(validade)}.`);
			gravar.push({ item: parseInt(it.item, 10) || 0, produto, setor, rotulo, lote_serie: Number(r.CODIGO), lote: texto(r.LOTE), serie: texto(r.SERIE), quantidade: l.quantidade });
		}
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));

	for (const setor of [...new Set(gravar.map((g) => g.setor))].sort((a, b) => a - b)) {
		const doSetor = gravar.filter((g) => g.setor === setor);
		const ids = [...new Set(doSetor.map((g) => g.lote_serie))].sort((a, b) => a - b);
		const saldos = await amb.q(`SELECT LOTE_SERIE, ESTOQUE FROM ${amb.PRI}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN (:ids) FOR UPDATE`, { setor, ids });
		const pedidos = await amb.q(sqlReservaPedidos(amb.PRI), { setor, orcamento: 0, ids });
		const ordens = await amb.q(sqlReservaProducoes(amb.PRI, amb.PROD), { setor, producao, item: -1, ids });
		for (const id of ids) {
			const g = doSetor.find((x) => x.lote_serie === id);
			const quantidade = arred(doSetor.filter((x) => x.lote_serie === id).reduce((s, x) => s + x.quantidade, 0));
			const saldo = numero((saldos.find((x) => Number(x.LOTE_SERIE) === id) || {}).ESTOQUE);
			const emPedidos = Math.max(0, numero((pedidos.find((x) => Number(x.lote_serie) === id) || {}).reservado));
			const op = ordens.find((x) => Number(x.lote_serie) === id) || {};
			const disponivel = arred(saldo - emPedidos - numero(op.outras));
			if (quantidade - disponivel > 0.0000001) {
				const usos = [emPedidos > 0 && `${qtd(emPedidos)} separado em pedidos de venda`, numero(op.outras) > 0 && `${qtd(op.outras)} separado para a(s) ordem(ns) ${op.ordens}`].filter(Boolean);
				problemas.push(`${g.rotulo}: o ${nomeLote(g)} tem ${qtd(Math.max(0, disponivel))} disponível no setor ${setor} (saldo ${qtd(saldo)}${usos.length ? `; ${usos.join('; ')}` : ''}) e a separação pede ${qtd(quantidade)}.`);
			}
		}
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));

	await apagarReservaOrca(amb, { producao });
	for (const g of gravar) {
		await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_orca (ORCAMENTO, SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_MOV, SINCRONIZADO, LIG_ID_PRODUCAO)
			VALUES (0, :item, :lote, :quantidade, 0, 0, :producao)`, { item: g.item, lote: g.lote_serie, quantidade: arred(g.quantidade), producao });
	}
	return { avisos, lotes: gravar.map(({ rotulo, ...g }) => g) };
}

/**
 * Separação de lotes do pedido de venda (lotes_series_orca), gravada ao encerrar a separação (aplicativo e SAX
 * Separação pela API). Como o desktop (SeparPedidoComLeitor.pas 2340-2500 e SelectLoteSerie.pas):
 *   - cada item cujo produto controla lote/série e tem quantidade separada informa os lotes, com a soma igual à
 *     quantidade separada (série vale 1; lote repetido recusado); o lote tem de existir e ser do produto;
 *   - disponível do lote = saldo no setor do pedido (lote_serie_setor) menos o reservado pelos outros pedidos em aberto
 *     do setor (sqlReservaPedidos) e pelas ordens de produção abertas (sqlReservaProducoes); acima disso é 422 (o desktop limita a escolha a esse valor); vencido só gera aviso;
 *   - regrava a separação do pedido: as linhas já faturadas (QTDE_MOV > 0) ficam com QTDE_SEPARADA = 0, as demais
 *     saem, e cada lote escolhido é gravado (ou atualizado) com QTDE_SEPARADA e a SEQUENCIA do item (pro_orca);
 *   - nada muda de saldo: a baixa do lote é feita pela nota (rotina única), que marca QTDE_MOV.
 * itens: [{ sequencia, produto, quantidade, lotes: [{ loteSerie | lote, serie, quantidade }] }].
 * Devolve { avisos, lotes: [{ sequencia, produto, lote_serie, lote, serie, quantidade }] }.
 */
async function reservarOrca(amb, { orcamento, setor, itens = [], opcoes = {} }) {
	orcamento = parseInt(orcamento, 10) || 0;
	setor = parseInt(setor, 10) || 0;
	if (!orcamento) throw new Error('reservarOrca: informe o pedido.');
	const cfg = await configuracao(amb);
	const problemas = [];
	const avisos = [];
	const gravar = [];
	const hojeIso = hoje();
	for (const it of itens) {
		const produto = parseInt(it.produto, 10) || 0;
		const sequencia = parseInt(it.sequencia, 10) || 0;
		const quantidade = arred(it.quantidade);
		if (!produto || !sequencia) continue;
		const lotes = Array.isArray(it.lotes) ? it.lotes : [];
		const ctrl = await produtoControla(amb, produto);
		const rotulo = `O produto ${produto}${ctrl.descricao ? ` - ${ctrl.descricao}` : ''}`;
		if (!ctrl.controla) {
			if (lotes.length) problemas.push(`${rotulo} não controla lote/série (Cadastro de produtos > Estoque > Controla lote/série): retire os lotes do item.`);
			continue;
		}
		if (!(quantidade > 0)) continue;
		if (!setor) { problemas.push(`${rotulo} controla lote/série: o pedido não tem setor para escolher os lotes.`); continue; }
		const erros = conferirDistribuicao({ quantidade, lotes, tipo: cfg.tipo, rotulo });
		if (erros.length) { problemas.push(...erros); continue; }
		for (const l of lotes.map(normalizar)) {
			const r = await localizar(amb, produto, l);
			if (!r) { problemas.push(`${rotulo}: o ${nomeLote(l)} não existe (escolha um lote com saldo no setor).`); continue; }
			if (Number(r.PRODUTO) !== Number(produto)) { problemas.push(`${rotulo}: o ${nomeLote(l)} é do produto ${r.PRODUTO}, não deste.`); continue; }
			const validade = validadeDe(r);
			if (validade && validade < hojeIso) avisos.push(`${rotulo}: o ${nomeLote({ lote: r.LOTE, serie: r.SERIE })} venceu em ${dataBr(validade)}.`);
			gravar.push({ sequencia, produto, rotulo, lote_serie: Number(r.CODIGO), lote: texto(r.LOTE), serie: texto(r.SERIE), quantidade: l.quantidade });
		}
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));

	// Disponível: saldo do lote no setor (linhas travadas) menos o reservado pelos outros pedidos do setor
	const ids = [...new Set(gravar.map((g) => g.lote_serie))];
	if (ids.length) {
		const saldos = await amb.q(`SELECT LOTE_SERIE, ESTOQUE FROM ${amb.PRI}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN (:ids) FOR UPDATE`, { setor, ids });
		const reservas = await amb.q(sqlReservaPedidos(amb.PRI), { setor, orcamento, ids });
		const saldo = new Map(saldos.map((x) => [Number(x.LOTE_SERIE), numero(x.ESTOQUE)]));
		const reservado = new Map(reservas.map((x) => [Number(x.lote_serie), numero(x.reservado)]));
		// Lotes separados para ordens de produção abertas também não estão disponíveis para o pedido
		const ordens = new Map((await amb.q(sqlReservaProducoes(amb.PRI, amb.PROD), { setor, producao: 0, item: -1, ids })).map((x) => [Number(x.lote_serie), x]));
		const pedido = new Map();
		for (const g of gravar) pedido.set(g.lote_serie, arred((pedido.get(g.lote_serie) || 0) + g.quantidade));
		for (const [id, quantidade] of pedido) {
			const g = gravar.find((x) => x.lote_serie === id);
			const op = ordens.get(id) || {};
			const disponivel = arred((saldo.get(id) || 0) - Math.max(0, reservado.get(id) || 0) - numero(op.outras));
			if (quantidade - disponivel > 0.0000001) {
				const res = reservado.get(id) || 0;
				problemas.push(`${g.rotulo}: o ${nomeLote(g)} tem ${qtd(Math.max(0, disponivel))} disponível no setor ${setor} (saldo ${qtd(saldo.get(id) || 0)}${res > 0 ? `, ${qtd(res)} já separado em outros pedidos` : ''}${numero(op.outras) > 0 ? `, ${qtd(op.outras)} separado para a(s) ordem(ns) de produção ${op.ordens}` : ''}) e a separação pede ${qtd(quantidade)}.`);
			}
		}
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));

	// Regrava a separação do pedido (linhas do pedido de venda; as da OP têm LIG_ID_PRODUCAO)
	await amb.exec(`UPDATE ${amb.PRI}.lotes_series_orca SET QTDE_SEPARADA = 0 WHERE ORCAMENTO = :orcamento AND LIG_ID_PRODUCAO IS NULL AND QTDE_MOV > 0`, { orcamento });
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_orca WHERE ORCAMENTO = :orcamento AND LIG_ID_PRODUCAO IS NULL AND QTDE_MOV <= 0`, { orcamento });
	for (const g of gravar) {
		const chave = { orcamento, sequencia: g.sequencia, lote: g.lote_serie, quantidade: arred(g.quantidade) };
		// Linha já faturada do mesmo lote e item continua (QTDE_MOV); senão uma linha nova
		const [existe] = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.lotes_series_orca
			WHERE ORCAMENTO = :orcamento AND SEQUENCIA = :sequencia AND LOTE_SERIE = :lote AND LIG_ID_PRODUCAO IS NULL ORDER BY CODIGO LIMIT 1`, chave);
		if (existe) await amb.exec(`UPDATE ${amb.PRI}.lotes_series_orca SET QTDE_SEPARADA = :quantidade WHERE CODIGO = :codigo`, { ...chave, codigo: existe.CODIGO });
		else {
			await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_orca (ORCAMENTO, SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_MOV, SINCRONIZADO)
				VALUES (:orcamento, :sequencia, :lote, :quantidade, 0, 0)`, chave);
		}
	}
	return { avisos, lotes: gravar.map(({ rotulo, ...g }) => g) };
}

/**
 * Conferência do recebimento (separação do pedido de compra, lotes_series_comp), gravada pela conferência do aplicativo
 * e do SAX Web (services/compra/conferencia_recebimento.js). Como o desktop (SeparPedido.pas com COMP_VEND = 'C',
 * 995-1180, e u_InsereLoteSerie.pas na compra), com as correções aprovadas em 13/11/2026:
 *   - cada item cujo produto controla lote/série e tem quantidade conferida informa os lotes, com a soma igual à
 *     quantidade conferida (série vale 1; repetido recusado); é uma ENTRADA: o lote pode ser novo;
 *   - lote existente do produto (código ou produto + lote + série) é reaproveitado; lote novo nasce com o FORNECEDOR do
 *     pedido (o desktop grava 0), a fabricação e a validade (obrigatória com EXIGIR_PRAZO_VALIDADE_LOTE_MONT, por lote);
 *     série nova que já existe com saldo é recusada, como na nota;
 *   - regrava a separação do pedido: linhas já faturadas (QTDE_MOV > 0) ficam com QTDE_SEPARADA = 0, as demais saem;
 *     os lotes criados para o pedido que deixaram de ser usados saem do cadastro quando não têm saldo, movimento nem
 *     outro documento (o desktop apaga sem conferir os outros documentos);
 *   - nada muda de saldo: a entrada do lote é feita pela nota de entrada, que marca QTDE_MOV.
 * itens: TODOS os itens conferíveis do pedido [{ sequencia, produto, quantidade, lotes }] (a gravação substitui tudo).
 * Devolve { avisos, lotes: [{ sequencia, produto, lote_serie, lote, serie, validade, quantidade, novo }] }.
 */
async function separarCompra(amb, { ordem, fornecedor = 0, itens = [], opcoes = {} }) {
	ordem = parseInt(ordem, 10) || 0;
	fornecedor = parseInt(fornecedor, 10) || 0;
	if (!ordem) throw new Error('separarCompra: informe o pedido de compra.');
	const cfg = await configuracao(amb);
	const problemas = [];
	const avisos = [];
	const gravar = [];
	for (const it of itens) {
		const produto = parseInt(it.produto, 10) || 0;
		const sequencia = parseInt(it.sequencia, 10) || 0;
		const quantidade = arred(it.quantidade);
		if (!produto || !sequencia) continue;
		const lotes = Array.isArray(it.lotes) ? it.lotes.filter((l) => numero(l && l.quantidade) > 0) : [];
		const ctrl = await produtoControla(amb, produto);
		const rotulo = `Item ${sequencia} (produto ${produto}${ctrl.descricao ? ` - ${ctrl.descricao}` : ''})`;
		if (!ctrl.controla) {
			if (lotes.length) problemas.push(`${rotulo}: o produto não controla lote/série (Cadastro de produtos > Estoque > Controla lote/série); retire os lotes do item.`);
			continue;
		}
		if (!(quantidade > 0)) continue;
		const erros = conferirDistribuicao({ quantidade, lotes, tipo: cfg.tipo, rotulo });
		if (erros.length) { problemas.push(...erros); continue; }
		const doItem = [];
		for (const l of lotes.map(normalizar)) {
			let r = await localizar(amb, produto, l);
			if (l.id && !r) { problemas.push(`${rotulo}: o ${nomeLote(l)} não existe.`); continue; }
			if (r && Number(r.PRODUTO) !== Number(produto)) { problemas.push(`${rotulo}: o ${nomeLote(l)} é do produto ${r.PRODUTO}, não deste.`); continue; }
			if (r && l.validade && validadeDe(r) && validadeDe(r) !== l.validade) {
				avisos.push(`${rotulo}: o ${nomeLote({ lote: r.LOTE, serie: r.SERIE })} já está cadastrado com validade ${dataBr(validadeDe(r))}; a validade informada (${dataBr(l.validade)}) não altera o cadastro.`);
			}
			if (!r) {
				if (cfg.exigirValidade && cfg.tipo !== 'S' && l.lote && !l.validade) {
					problemas.push(`${rotulo}: informe a validade do lote ${l.lote} (Parâmetros > Parâmetros do sistema > Exigir prazo de validade do lote).`);
					continue;
				}
				if (problemas.length) continue;
				const id = await amb.inserir(`INSERT INTO ${amb.PUB}.lotes_series (PRODUTO, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ATIVO)
					VALUES (:produto, :lote, :serie, :fornecedor, :fabric, :valid, 'S') ON DUPLICATE KEY UPDATE CODIGO = LAST_INSERT_ID(CODIGO)`, {
					produto, lote: l.lote, serie: l.serie, fornecedor, fabric: l.fabricacao || '0000-00-00', valid: l.validade || '0000-00-00',
				});
				r = { CODIGO: id, PRODUTO: produto, LOTE: l.lote, SERIE: l.serie, DATA_VALID: l.validade || null, novo: true };
				auditarLoteNovo(amb, opcoes, { codigo: id, dados: { produto, lote: l.lote, serie: l.serie, fornecedor, fabricacao: l.fabricacao, validade: l.validade, origem: `Conferência do recebimento do pedido de compra ${ordem}` } });
			}
			doItem.push({ sequencia, produto, rotulo, lote_serie: Number(r.CODIGO), lote: texto(r.LOTE), serie: texto(r.SERIE), validade: validadeDe(r), quantidade: l.quantidade, novo: !!r.novo });
		}
		const ids = doItem.map((g) => g.lote_serie);
		if (new Set(ids).size !== ids.length) problemas.push(`${rotulo}: o mesmo lote/série foi informado mais de uma vez.`);
		gravar.push(...doItem);
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));

	// Série que entra de novo: a mesma série do produto não pode ter saldo (como na entrada pela nota)
	for (const g of gravar.filter((x) => x.serie && !x.novo)) {
		const [s] = await amb.q(`SELECT SUM(ESTOQUE) saldo FROM ${amb.PRI}.lote_serie_setor WHERE LOTE_SERIE = :id`, { id: g.lote_serie });
		if (s && numero(s.saldo) > 0) problemas.push(`${g.rotulo}: a série ${g.serie} já está cadastrada e tem saldo ${qtd(s.saldo)}; uma série não entra duas vezes.`);
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));

	// Regrava a separação do pedido; os lotes deste pedido que deixaram de ser usados e não têm saldo, movimento nem outro
	// documento saem do cadastro
	const novos = [...new Set(gravar.map((g) => g.lote_serie))];
	const antigos = (await amb.q(`SELECT DISTINCT LOTE_SERIE FROM ${amb.PRI}.lotes_series_comp WHERE ORDEM = :ordem AND QTDE_MOV <= 0`, { ordem }))
		.map((x) => Number(x.LOTE_SERIE)).filter((id) => id && !novos.includes(id));
	await amb.exec(`UPDATE ${amb.PRI}.lotes_series_comp SET QTDE_SEPARADA = 0 WHERE ORDEM = :ordem AND QTDE_MOV > 0`, { ordem });
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_comp WHERE ORDEM = :ordem AND QTDE_MOV <= 0`, { ordem });
	if (antigos.length) {
		await amb.exec(`DELETE FROM ${amb.PUB}.lotes_series WHERE CODIGO IN (:antigos)
			AND CODIGO NOT IN (SELECT LOTE_SERIE FROM ${amb.PRI}.lote_serie_setor WHERE LOTE_SERIE IN (:antigos))
			AND CODIGO NOT IN (SELECT LOTE_SERIE FROM ${amb.PRI}.mvto_lotes_series WHERE LOTE_SERIE IN (:antigos))
			AND CODIGO NOT IN (SELECT LOTE_SERIE FROM ${amb.PRI}.lotes_series_comp WHERE LOTE_SERIE IN (:antigos))
			AND CODIGO NOT IN (SELECT LOTE_SERIE FROM ${amb.PRI}.lotes_series_orca WHERE LOTE_SERIE IN (:antigos))`, { antigos });
	}
	for (const g of gravar) {
		const chave = { ordem, sequencia: g.sequencia, lote: g.lote_serie, quantidade: arred(g.quantidade) };
		const [existe] = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.lotes_series_comp WHERE ORDEM = :ordem AND SEQUENCIA = :sequencia AND LOTE_SERIE = :lote`, chave);
		if (existe) await amb.exec(`UPDATE ${amb.PRI}.lotes_series_comp SET QTDE_SEPARADA = :quantidade WHERE CODIGO = :codigo`, { ...chave, codigo: existe.CODIGO });
		else {
			await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_comp (ORDEM, SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_MOV, SINCRONIZADO)
				VALUES (:ordem, :sequencia, :lote, :quantidade, 0, 0)`, chave);
		}
	}
	return { avisos, lotes: gravar.map(({ rotulo, ...g }) => g) };
}

/* ------------------------------------------------------------------------------------------------------------------
 * BALANÇO (lotes_series_balanco): lotes contados na contagem (DIG_REDIG D) e na recontagem (R), com a foto do saldo do
 * lote no setor (ESTOQUE) e a quantidade contada (QTDE, na unidade do setor). Não mexe no estoque: o saldo dos lotes
 * muda só no encerramento, pelos movimentos da rotina única. Chamado só por services/estoque/balanco_inventario.js,
 * com o ambiente dele (amb.q para leitura, amb.exec para gravação, amb.PRI e amb.PUB).
 * ------------------------------------------------------------------------------------------------------------------ */

const numeroBal = (v) => Number(v) || 0;
const arredBal = (v) => Math.round(numeroBal(v) * 1e7) / 1e7;
const textoBal = (v) => String(v ?? '').trim();

const balanco = {
	/** Foto da abertura: os lotes com saldo no setor dos produtos do balanço, com quantidade contada zero (desktop). */
	async foto(amb, { balanco: codigo, setor }) {
		await amb.exec(`INSERT IGNORE INTO ${amb.PRI}.lotes_series_balanco (BALANCO, SETOR, DIG_REDIG, PRODUTO, LOTE_SERIE, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ESTOQUE, QTDE)
			SELECT :balanco, lss.SETOR, 'D', ls.PRODUTO, ls.CODIGO, IFNULL(ls.LOTE, ''), IFNULL(ls.SERIE, ''), IFNULL(ls.FORNECEDOR, 0), IFNULL(ls.DATA_FABRIC, '0000-00-00'), IFNULL(ls.DATA_VALID, '0000-00-00'), lss.ESTOQUE, 0
			FROM ${amb.PRI}.lote_serie_setor lss JOIN ${amb.PUB}.lotes_series ls ON ls.CODIGO = lss.LOTE_SERIE
			JOIN ${amb.PRI}.itens_balanco i ON i.BALANCO = :balanco AND i.PRODUTO = ls.PRODUTO AND i.SETOR = lss.SETOR
			JOIN ${amb.PUB}.cad_prod p ON p.CODIGO = ls.PRODUTO AND p.CONTR_LOTE_SERIE = 'S'
			WHERE lss.SETOR = :setor AND lss.ESTOQUE <> 0`, { balanco: codigo, setor });
	},

	/** Troca os lotes contados de um produto numa etapa (contagem ou recontagem) pelos da lista. */
	async gravarContados(amb, { balanco: codigo, setor, produto, etapa, lotes = [] }) {
		const dr = etapa === 'recontagem' ? 'R' : 'D';
		const estoques = new Map((await amb.q(`SELECT LOTE_SERIE id, ESTOQUE e FROM ${amb.PRI}.lote_serie_setor WHERE SETOR = :setor AND PRODUTO = :produto`, { setor, produto }))
			.map((x) => [numeroBal(x.id), arredBal(x.e)]));
		await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_balanco WHERE BALANCO = :balanco AND SETOR = :setor AND PRODUTO = :produto AND DIG_REDIG = :dr`, { balanco: codigo, setor, produto, dr });
		for (const l of lotes) {
			await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_balanco (BALANCO, SETOR, DIG_REDIG, PRODUTO, LOTE_SERIE, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ESTOQUE, QTDE)
				VALUES (:balanco, :setor, :dr, :produto, :id, :lote, :serie, 0, :fabric, :valid, :estoque, :qtde)`, {
				balanco: codigo, setor, dr, produto, id: numeroBal(l.lote_serie), lote: textoBal(l.lote).slice(0, 50), serie: textoBal(l.serie).slice(0, 50),
				fabric: l.fabricacao || '0000-00-00', valid: l.validade || '0000-00-00', estoque: numeroBal(estoques.get(numeroBal(l.lote_serie))), qtde: arredBal(l.quantidade),
			});
		}
	},

	/** Zera os lotes contados de um produto numa etapa (os lotes novos, sem código, saem). */
	async zerarContados(amb, { balanco: codigo, produto, dr }) {
		await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_balanco WHERE BALANCO = :balanco AND PRODUTO = :produto AND DIG_REDIG = :dr AND LOTE_SERIE = 0`, { balanco: codigo, produto, dr });
		await amb.exec(`UPDATE ${amb.PRI}.lotes_series_balanco SET QTDE = 0 WHERE BALANCO = :balanco AND PRODUTO = :produto AND DIG_REDIG = :dr`, { balanco: codigo, produto, dr });
	},

	/** Copia os lotes de uma etapa para a outra (divergência resolvida). */
	async copiarContados(amb, { balanco: codigo, lista, drDe, drPara }) {
		await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_balanco WHERE BALANCO = :balanco AND PRODUTO IN (:lista) AND DIG_REDIG = :drPara`, { balanco: codigo, lista, drPara });
		await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_balanco (BALANCO, SETOR, DIG_REDIG, PRODUTO, LOTE_SERIE, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ESTOQUE, QTDE)
			SELECT BALANCO, SETOR, :drPara, PRODUTO, LOTE_SERIE, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ESTOQUE, QTDE
			FROM ${amb.PRI}.lotes_series_balanco WHERE BALANCO = :balanco AND PRODUTO IN (:lista) AND DIG_REDIG = :drDe`, { balanco: codigo, lista, drPara, drDe });
	},

	/** Apaga os lotes contados do balanço (exclusão do balanço aberto). */
	async apagar(amb, codigo) {
		await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_balanco WHERE BALANCO = :codigo`, { codigo });
	},
};

module.exports = {
	preparar, conferirDistribuicao, repartir, normalizar, configuracao, produtoControla, reservarMovint, apagarMovint, TIPOS,
	apagarReservaOrca, reservarOrca, reservarProducao, sqlReservaPedidos, sqlReservaProducoes, lotesPedidoCompra, concluirMontagem, estornarMontagem, apagarMontagem, separarCompra, gravarEmpenho,
	balanco,
};

/* ------------------------------------------------------------------------------------------------------------------
 * CADASTRO DE PRODUTOS: ligar e desligar o "Controla lote/série" (bloco acrescentado pela etapa 5 do cadastro de
 * produtos; chamado só por controllers/compra/produto_lote.js, dentro da transação da gravação do produto).
 * Como o desktop (CadProdutos.pas):
 *   - desligar (5824-5860): só sem lote/série identificado (LOTE ou SERIE preenchidos; conferido também em 4999-5013);
 *     apaga o que sobrou do produto (o lote vazio e o que aponta para ele) em lote_serie_setor, mvto_lotes_series,
 *     lotes_series_balanco, lotes_series_comp, lotes_series_orca e lotes_series;
 *   - ligar num produto já gravado (6619-6716): cria o lote vazio (LOTE e SERIE em branco, fornecedor 0, sem datas)
 *     e liga a ele os itens de balanço (itens_balanco, digitação e redigitação), de pedido de compra (pro_comp), de
 *     orçamento/pedido (pro_orca) e os movimentos do produto (mvto_produtos). O produto novo não ganha o lote vazio.
 * Diferenças pontuais: o lote vazio que já exista é reaproveitado (chave única PRODUTO, LOTE, SERIE) e as cópias usam
 * INSERT IGNORE (não duplicam); movimento com tipo que mvto_lotes_series não aceita (PED, I, ORIGEM) não é copiado
 * (o desktop gravaria o tipo em branco); a cópia leva também o ENT_SAI do movimento.
 * ------------------------------------------------------------------------------------------------------------------ */

const TIPOS_MVTO_LOTE = ['A', 'B', 'E', 'F', 'P', 'PU', 'PP', 'PSD', 'PST', 'R', 'C', 'Q', 'T', 'J'];

function ambienteCadastro(transaction) {
	if (!transaction || !transaction.sequelize) throw new Error('O controle de lote do cadastro exige uma transação.');
	const { QueryTypes } = require('sequelize');
	const prefixo = require('../../utils/banco_empresa').prefixo();
	const seq = transaction.sequelize;
	return {
		transaction, PRI: `${prefixo}_principal`, PUB: `${prefixo}_publico`,
		q: (sql, replacements = {}) => seq.query(sql, { replacements, type: QueryTypes.SELECT, transaction }),
		exec: async (sql, replacements = {}) => {
			const [r] = await seq.query(sql, { replacements, transaction });
			return r && r.affectedRows !== undefined ? r.affectedRows : 0;
		},
	};
}

/** Desliga o controle no cadastro: recusa (422) com lote/série identificado; senão apaga o lote vazio e os vínculos dele. */
async function desligarControleCadastro({ produto, transaction }) {
	produto = parseInt(produto, 10) || 0;
	if (!produto) throw new Error('desligarControleCadastro: informe o produto.');
	const amb = ambienteCadastro(transaction);
	const [ident] = await amb.q(`SELECT COUNT(*) qtd FROM ${amb.PUB}.lotes_series WHERE PRODUTO = :produto AND (LOTE <> '' OR SERIE <> '')`, { produto });
	if (numero(ident && ident.qtd) > 0) {
		throw new ErroEstoque(422, 'Não é possível alterar o controle de lote/série de um produto que já possua lançamentos (lotes ou séries cadastrados).', [{ produto, motivo: 'lote/série identificado' }]);
	}
	const sub = `SELECT CODIGO FROM ${amb.PUB}.lotes_series WHERE PRODUTO = :produto`;
	const apagados = {
		lote_serie_setor: await amb.exec(`DELETE FROM ${amb.PRI}.lote_serie_setor WHERE LOTE_SERIE IN (${sub})`, { produto }),
		mvto_lotes_series: await amb.exec(`DELETE FROM ${amb.PRI}.mvto_lotes_series WHERE LOTE_SERIE IN (${sub})`, { produto }),
		lotes_series_balanco: await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_balanco WHERE PRODUTO = :produto`, { produto }),
		lotes_series_comp: await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_comp WHERE LOTE_SERIE IN (${sub})`, { produto }),
		lotes_series_orca: await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_orca WHERE LOTE_SERIE IN (${sub})`, { produto }),
	};
	apagados.lotes_series = await amb.exec(`DELETE FROM ${amb.PUB}.lotes_series WHERE PRODUTO = :produto`, { produto });
	return apagados;
}

/** Liga o controle num produto já gravado: cria (ou reaproveita) o lote vazio e liga a ele balanços, pedidos e movimentos. */
async function ligarControleCadastro({ produto, transaction }) {
	produto = parseInt(produto, 10) || 0;
	if (!produto) throw new Error('ligarControleCadastro: informe o produto.');
	const amb = ambienteCadastro(transaction);
	await amb.exec(`INSERT INTO ${amb.PUB}.lotes_series (PRODUTO, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID)
		VALUES (:produto, '', '', 0, '0000-00-00', '0000-00-00') ON DUPLICATE KEY UPDATE CODIGO = CODIGO`, { produto });
	const [vazio] = await amb.q(`SELECT CODIGO FROM ${amb.PUB}.lotes_series WHERE PRODUTO = :produto AND LOTE = '' AND SERIE = '' ORDER BY CODIGO LIMIT 1`, { produto });
	const lote = numero(vazio && vazio.CODIGO);
	if (!lote) throw new Error('ligarControleCadastro: o lote vazio não foi criado.');
	const r = { produto, lote };
	const balanco = (dig, coluna) => amb.exec(`INSERT IGNORE INTO ${amb.PRI}.lotes_series_balanco (BALANCO, SETOR, DIG_REDIG, PRODUTO, LOTE_SERIE,
			LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ESTOQUE, QTDE)
		SELECT BALANCO, SETOR, '${dig}', :produto, :lote, '', '', 0, '0000-00-00', '0000-00-00', ESTOQUE, ${coluna}
		FROM ${amb.PRI}.itens_balanco WHERE PRODUTO = :produto`, { produto, lote });
	r.balanco = (await balanco('R', 'REDIGIT')) + (await balanco('D', 'DIGIT'));
	r.compras = await amb.exec(`INSERT IGNORE INTO ${amb.PRI}.lotes_series_comp (ORDEM, SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_MOV)
		SELECT ORDEM, SEQUENCIA, :lote, QTDE_SEPARADA, QTDE_MOV FROM ${amb.PRI}.pro_comp WHERE PRODUTO = :produto`, { produto, lote });
	r.pedidos = await amb.exec(`INSERT IGNORE INTO ${amb.PRI}.lotes_series_orca (ORCAMENTO, SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_MOV)
		SELECT ORCAMENTO, SEQUENCIA, :lote, QTDE_SEPARADA, QTDE_MOV FROM ${amb.PRI}.pro_orca WHERE PRODUTO = :produto`, { produto, lote });
	r.movimentos = await amb.exec(`INSERT IGNORE INTO ${amb.PRI}.mvto_lotes_series (CHAVE_MVTO, ITEM, TIPO, LOTE_SERIE, QUANTIDADE, SETOR, ENT_SAI)
		SELECT CHAVE_MVTO, ITEM, TIPO, :lote, QUANTIDADE, SETOR, ENT_SAI FROM ${amb.PRI}.mvto_produtos
		WHERE PRODUTO = :produto AND TIPO IN (:tipos)`, { produto, lote, tipos: TIPOS_MVTO_LOTE });
	return r;
}

module.exports.desligarControleCadastro = desligarControleCadastro;
module.exports.ligarControleCadastro = ligarControleCadastro;

/* ------------------------------------------------------------------------------------------------------------------
 * LIMPEZA DE VENDAS (Otimiza Orçamento / Pedido de Venda / Faturamento; chamado só por
 * services/vendas/otimizacao/exclusao.js, na transação de cada registro). Apaga o que é de lote/série do documento,
 * como o desktop (VENDAS/ExcluirPed.pas btnExcluirClick e _Shared/ExcluirNotas.pas ExclusaoDados):
 *   - orçamento/pedido: a reserva de lotes (lotes_series_orca);
 *   - nota: os lotes/séries do cadastro usados pela nota (lotes_series, banco publico), o movimento de lotes da nota
 *     (mvto_lotes_series) e a reserva de lotes do faturamento (lotes_series_ped_fatur).
 * Não mexe em saldo (lote_serie_setor): é a limpeza de histórico do desktop.
 * db = { PRI, PUB, existe(banco, tabela), consultar(sql, params), executar(sql, params) } já na transação de quem chama.
 * ------------------------------------------------------------------------------------------------------------------ */
async function excluirNaLimpeza(db, { orcamento = 0, nota = 0 } = {}) {
	orcamento = parseInt(orcamento, 10) || 0;
	nota = parseInt(nota, 10) || 0;
	if (orcamento && db.existe('pri', 'lotes_series_orca')) {
		await db.executar(`DELETE FROM ${db.PRI}.lotes_series_orca WHERE ORCAMENTO IN (:valores)`, { valores: [orcamento] });
	}
	if (!nota) return;
	if (db.existe('pri', 'mvto_lotes_series')) {
		if (db.existe('pub', 'lotes_series')) {
			const usados = (await db.consultar(`SELECT LOTE_SERIE AS c FROM ${db.PRI}.mvto_lotes_series WHERE CHAVE_MVTO = :codigo`, { codigo: nota }))
				.map((l) => Number(l.c)).filter((n) => n > 0);
			if (usados.length) await db.executar(`DELETE FROM ${db.PUB}.lotes_series WHERE CODIGO IN (:valores)`, { valores: usados });
		}
		await db.executar(`DELETE FROM ${db.PRI}.mvto_lotes_series WHERE CHAVE_MVTO IN (:valores)`, { valores: [nota] });
	}
	if (db.existe('pri', 'lotes_series_ped_fatur')) {
		await db.executar(`DELETE FROM ${db.PRI}.lotes_series_ped_fatur WHERE FATUR IN (:valores)`, { valores: [nota] });
	}
}

module.exports.excluirNaLimpeza = excluirNaLimpeza;

/* ------------------------------------------------------------------------------------------------------------------
 * FATURAMENTO DO PEDIDO DE VENDA (services/vendas/faturar_pedido, etapa 1 do faturamento de saída, 05/12/2026):
 * vínculo dos lotes separados no pedido com a nota (lotes_series_ped_fatur) e baixa da separação (lotes_series_orca),
 * e o estorno disso na exclusão da nota (DADOS.pas l. 16712-16990). O saldo e o movimento do lote vão pela rotina
 * única (mov.lotes em movimento.js); aqui só as reservas e os vínculos por documento. Na transação de quem chama.
 * ------------------------------------------------------------------------------------------------------------------ */

/** Lotes do item faturados na nota: grava o vínculo e baixa a separação. lotes = [{ lote, quantidade }]. */
async function faturarLotesPedido({ pedido, nota, sequencia, lotes = [], transaction }) {
	const amb = ambienteCadastro(transaction);
	for (const l of lotes) {
		const q = Number(l.quantidade) || 0;
		if (!(q > 0)) continue;
		const chave = { pedido, nota, seq: sequencia, lote: Number(l.lote) || 0, q };
		await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, LOTE_SERIE, QTDE_MOV)
			VALUES (:pedido, 'V', :nota, :seq, :lote, :q)`, chave);
		await amb.exec(`UPDATE ${amb.PRI}.lotes_series_orca SET QTDE_MOV = QTDE_MOV + :q, QTDE_SEPARADA = GREATEST(0, QTDE_SEPARADA - :q)
			WHERE ORCAMENTO = :pedido AND SEQUENCIA = :seq AND LOTE_SERIE = :lote`, chave);
	}
}

/** Exclusão da nota: devolve à separação do pedido os lotes que a nota levou e apaga o vínculo. Contrato mantém QTDE_MOV. */
async function estornarLotesPedido({ pedido, nota, contrato = false, transaction }) {
	const amb = ambienteCadastro(transaction);
	const lotes = await amb.q(`SELECT SEQUENCIA, LOTE_SERIE, QTDE_MOV FROM ${amb.PRI}.lotes_series_ped_fatur
		WHERE PEDIDO = :pedido AND COMP_VEND = 'V' AND FATUR = :nota`, { pedido, nota });
	for (const l of lotes) {
		await amb.exec(`UPDATE ${amb.PRI}.lotes_series_orca SET ${contrato ? '' : 'QTDE_MOV = GREATEST(0, QTDE_MOV - :mov), '}QTDE_SEPARADA = QTDE_SEPARADA + :mov
			WHERE ORCAMENTO = :pedido AND SEQUENCIA = :seq AND LOTE_SERIE = :lote`, { mov: Number(l.QTDE_MOV) || 0, pedido, seq: Number(l.SEQUENCIA) || 0, lote: Number(l.LOTE_SERIE) || 0 });
	}
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_ped_fatur WHERE PEDIDO = :pedido AND COMP_VEND = 'V' AND FATUR = :nota`, { pedido, nota });
	return lotes.length;
}

/**
 * Pedido de compra na nota de entrada (services/compra/pedido_na_nota.js): os lotes do item que foram conferidos no
 * recebimento (lotes_series_comp) baixam da conferência e ficam ligados à nota. O lote que não foi conferido (ou passa
 * do conferido) não é ligado ao pedido. Devolve { ligada: quantidade ligada, fora: [{ lote, nome }] }. lotes = [{ lote, quantidade }], na unidade do pedido.
 */
async function faturarLotesCompra({ pedido, nota, sequencia, lotes = [], transaction }) {
	const amb = ambienteCadastro(transaction);
	const fora = [];
	let ligada = 0;
	for (const l of lotes) {
		const q = arred(l.quantidade);
		if (!(q > 0)) continue;
		const chave = { pedido, nota, seq: sequencia, lote: Number(l.lote) || 0, q };
		const [c] = await amb.q(`SELECT QTDE_SEPARADA FROM ${amb.PRI}.lotes_series_comp WHERE ORDEM = :pedido AND SEQUENCIA = :seq AND LOTE_SERIE = :lote FOR UPDATE`, chave);
		if (!c || q - numero(c.QTDE_SEPARADA) > 0.000001) {
			const [ls] = await amb.q(`SELECT LOTE, SERIE FROM ${amb.PUB}.lotes_series WHERE CODIGO = :lote`, chave);
			fora.push({ lote: chave.lote, nome: nomeLote({ id: chave.lote, lote: texto(ls && ls.LOTE), serie: texto(ls && ls.SERIE) }) });
			continue;
		}
		await amb.exec(`INSERT INTO ${amb.PRI}.lotes_series_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, LOTE_SERIE, QTDE_MOV)
			VALUES (:pedido, 'C', :nota, :seq, :lote, :q)`, chave);
		await amb.exec(`UPDATE ${amb.PRI}.lotes_series_comp SET QTDE_MOV = QTDE_MOV + :q, QTDE_SEPARADA = GREATEST(0, QTDE_SEPARADA - :q)
			WHERE ORDEM = :pedido AND SEQUENCIA = :seq AND LOTE_SERIE = :lote`, chave);
		ligada = arred(ligada + q);
	}
	return { ligada, fora };
}

/** Exclusão da nota: devolve à conferência os lotes que ela levou e apaga o vínculo. Devolve Map item → quantidade devolvida. */
async function estornarLotesCompra({ pedido, nota, transaction }) {
	const amb = ambienteCadastro(transaction);
	const devolvido = new Map();
	const lotes = await amb.q(`SELECT SEQUENCIA, LOTE_SERIE, QTDE_MOV FROM ${amb.PRI}.lotes_series_ped_fatur
		WHERE PEDIDO = :pedido AND COMP_VEND = 'C' AND FATUR = :nota`, { pedido, nota });
	for (const l of lotes) {
		const seq = numero(l.SEQUENCIA);
		const linhas = await amb.exec(`UPDATE ${amb.PRI}.lotes_series_comp SET QTDE_MOV = GREATEST(0, QTDE_MOV - :mov), QTDE_SEPARADA = QTDE_SEPARADA + :mov
			WHERE ORDEM = :pedido AND SEQUENCIA = :seq AND LOTE_SERIE = :lote`, { mov: numero(l.QTDE_MOV), pedido, seq, lote: numero(l.LOTE_SERIE) });
		if (linhas) devolvido.set(seq, arred((devolvido.get(seq) || 0) + numero(l.QTDE_MOV)));
	}
	await amb.exec(`DELETE FROM ${amb.PRI}.lotes_series_ped_fatur WHERE PEDIDO = :pedido AND COMP_VEND = 'C' AND FATUR = :nota`, { pedido, nota });
	return devolvido;
}

module.exports.faturarLotesCompra = faturarLotesCompra;
module.exports.estornarLotesCompra = estornarLotesCompra;
module.exports.faturarLotesPedido = faturarLotesPedido;
module.exports.estornarLotesPedido = estornarLotesPedido;
