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
		throw new ErroEstoque(422, `${rotulo} controla lote/série e ${fluxo} do SAX Web ainda não informa os lotes: faça pelo SAX desktop.`, [{ produto, setor, motivo: 'lote/série não informado' }]);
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

module.exports = { preparar, conferirDistribuicao, repartir, normalizar, configuracao, produtoControla, reservarMovint, apagarMovint, TIPOS };
