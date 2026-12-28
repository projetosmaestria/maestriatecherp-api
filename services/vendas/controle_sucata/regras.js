const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, isoLocal, valorReais, r2 } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do Controle de Sucata: filtros (os do desktop), condições SQL da lista, saldo corrido em quantidade,
 * dados do lançamento direto e o que cada lançamento permite.
 *
 * O saldo é de QUANTIDADE de sucata (o crédito soma, o débito subtrai), como o desktop:
 *   - saldo anterior = créditos − débitos antes do início do período, pela data escolhida (vencimento alterado,
 *     lançamento ou faturamento), da empresa, do cliente e do vendedor filtrados, aceitos ou não;
 *   - cada linha listada soma ou subtrai do saldo, na ordem da data e do código.
 */

const erro = (status, mensagem) => new ErroBaixa(status, mensagem);
function exigir(condicao, mensagem) {
	if (!condicao) throw erro(422, mensagem);
}

/** Lista "A,B" ou array → só os valores de `permitidos`; ausente → `padrao`. */
function lista(v, permitidos, padrao) {
	if (v === undefined || v === null || v === '') return padrao;
	const itens = (Array.isArray(v) ? v : String(v).split(',')).map(texto).filter((x) => permitidos.includes(x));
	return [...new Set(itens)];
}

/** Coluna da data do período (e da ordem) e a do saldo anterior, como o desktop. */
const COLUNAS_DATA = {
	vencimento: { periodo: 'ls.DATA_VENCIMENTO_ALTERADO', ordem: 'COALESCE(ls.DATA_VENCIMENTO_ORIGINAL, ls.DATA_VENCIMENTO_ALTERADO)', anterior: 'ls.DATA_VENCIMENTO_ALTERADO' },
	lancamento: { periodo: 'DATE(ls.DATA_LANCAMENTO)', ordem: 'COALESCE(ls.DATA_LANCAMENTO, ls.DATA_FATURAMENTO)', anterior: 'ls.DATA_LANCAMENTO' },
	faturamento: { periodo: 'ls.DATA_FATURAMENTO', ordem: 'COALESCE(ls.DATA_FATURAMENTO, ls.DATA_LANCAMENTO)', anterior: 'ls.DATA_FATURAMENTO' },
};

/**
 * Filtros com os padrões do desktop (inicializarVariaveisFiltroPesquisaControleSucata): mês atual pelo vencimento,
 * os dois tipos, crédito e débito, faixas de 0 a 9.999.999,99 de valor e de quantidade. Sem a 464.10 o vendedor é o
 * próprio usuário (como o filtro do desktop). O prazo do usuário (PRAZO_MESES_CONTA_CORRENTE) limita a data inicial.
 */
function normalizarFiltros(q = {}, { usuario, hoje = new Date() }) {
	let de = q.de === undefined || q.de === '' ? isoLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 1)) : dataIso(q.de);
	const ate = q.ate === undefined || q.ate === '' ? isoLocal(hoje) : dataIso(q.ate);
	exigir(de, 'Informe uma data inicial válida.');
	exigir(ate, 'Informe uma data final válida.');
	let minima = '';
	if (usuario.prazo_meses > 0) {
		minima = isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() - usuario.prazo_meses, hoje.getDate()));
		if (de < minima) de = minima;
	}
	exigir(de <= ate, 'A data inicial é maior que a final.');
	const faixa = (nome) => {
		const v = q[nome] === undefined || q[nome] === '' ? (/_ate$/.test(nome) ? t.FAIXA_MAXIMA : 0) : valorReais(q[nome]);
		exigir(Number.isFinite(v) && v >= 0, 'Informe números válidos nas faixas de valor e de quantidade.');
		return r2(v);
	};
	return {
		texto: texto(q.texto).slice(0, 100),
		empresa: inteiro(q.empresa),
		cliente: inteiro(q.cliente),
		vendedor: usuario.pode.outros_vendedores ? inteiro(q.vendedor) : usuario.codigo,
		data: t.DATAS[q.data] ? q.data : 'vencimento',
		de, ate, data_minima: minima,
		numero_faturamento: texto(q.numero_faturamento).replace(/\D/g, '').slice(0, 20),
		...Object.fromEntries(['valor_entrada_de', 'valor_entrada_ate', 'valor_saida_de', 'valor_saida_ate',
			'qtd_entrada_de', 'qtd_entrada_ate', 'qtd_saida_de', 'qtd_saida_ate'].map((n) => [n, faixa(n)])),
		tipos: lista(q.tipos, Object.keys(t.TIPOS_DOCUMENTO), Object.keys(t.TIPOS_DOCUMENTO)),
		movimentos: lista(q.movimentos, Object.keys(t.MOVIMENTOS), Object.keys(t.MOVIMENTOS)),
		aceite: t.ACEITES[q.aceite] ? q.aceite : 'todos',
	};
}

/**
 * Empresas (filiais) liberadas ao usuário (utils/filiais_usuario.permitidas: null = todas, [] = nenhuma), como
 * condição SQL sobre a coluna da empresa do lançamento.
 */
function condicaoFiliais(filiais, coluna = 'ls.EMPRESA_ID') {
	if (filiais === null || filiais === undefined) return '';
	const lista = filiais.map(Number).filter(Number.isInteger);
	return lista.length ? `${coluna} IN (${lista.join(',')})` : '0 = 1';
}
const filialLiberada = (filiais, empresa) => filiais === null || filiais === undefined || filiais.map(Number).includes(Number(empresa));

/**
 * Condições SQL da lista (aliases: ls = lancamento_sucata, nf = cad_nf, cc = cad_clie do lançamento). Devolve
 * { sql, params }. Diferenças de propósito: SQL com parâmetros; o período pela data do lançamento inclui o dia final
 * inteiro; o filtro de aceite funciona (no desktop ele não chegava à consulta).
 */
function condicoes(f, { banco, filiais = null }) {
	const c = [`ls.TIPO_DOCUMENTO <> '${t.SALDO_ANTERIOR}'`];
	if (condicaoFiliais(filiais)) c.push(condicaoFiliais(filiais));
	const p = {};
	const mov = [];
	if (f.movimentos.includes('CREDITO')) mov.push("(ls.TIPO_MOVIMENTO = 'CREDITO' AND ls.VALOR BETWEEN :valor_entrada_de AND :valor_entrada_ate AND ls.QUANTIDADE BETWEEN :qtd_entrada_de AND :qtd_entrada_ate)");
	if (f.movimentos.includes('DEBITO')) mov.push("(ls.TIPO_MOVIMENTO = 'DEBITO' AND ls.VALOR BETWEEN :valor_saida_de AND :valor_saida_ate AND ls.QUANTIDADE BETWEEN :qtd_saida_de AND :qtd_saida_ate)");
	c.push(mov.length ? `(${mov.join(' OR ')})` : '0 = 1');
	['valor_entrada_de', 'valor_entrada_ate', 'valor_saida_de', 'valor_saida_ate', 'qtd_entrada_de', 'qtd_entrada_ate', 'qtd_saida_de', 'qtd_saida_ate']
		.forEach((k) => { p[k] = f[k]; });
	c.push(f.tipos.length ? 'ls.TIPO_DOCUMENTO IN (:tipos)' : '0 = 1');
	p.tipos = f.tipos.length ? f.tipos : ['-'];
	if (f.aceite !== 'todos') { c.push('ls.ACEITE = :aceite'); p.aceite = f.aceite; }
	if (f.empresa) { c.push('ls.EMPRESA_ID = :empresa'); p.empresa = f.empresa; }
	if (f.cliente) { c.push('ls.CLIENTE_ID = :cliente'); p.cliente = f.cliente; }
	if (f.vendedor) { c.push('ls.USUARIO_VENDEDOR_ID = :vendedor'); p.vendedor = f.vendedor; }
	c.push(`${COLUNAS_DATA[f.data].periodo} BETWEEN :de AND :ate`);
	Object.assign(p, { de: f.de, ate: f.ate });
	if (f.numero_faturamento) { c.push('nf.NUMERO_NF LIKE :numero_nf'); p.numero_nf = `%${f.numero_faturamento}%`; }
	if (f.texto) {
		// Como o desktop: número/pedido/cliente da nota, cliente do lançamento, descrição, observação e as notas
		// referenciadas pelo frete
		p.texto = `%${f.texto}%`;
		c.push(`(nf.NUMERO_NF LIKE :texto OR nf.PEDIDO LIKE :texto OR cc.NOME LIKE :texto OR nf.CODIGO_CLI_FOR LIKE :texto
			OR ls.DESCRICAO LIKE :texto OR ls.OBSERVACAO LIKE :texto
			OR EXISTS (SELECT 1 FROM ${banco.PRI}.fatur_refer fr
				INNER JOIN ${banco.PRI}.cad_nf nfr ON nfr.CODIGO = fr.REFERENCIADO
				LEFT JOIN ${banco.PUB}.cad_clie ccr ON ccr.CODIGO = nfr.CODIGO_CLI_FOR
				WHERE fr.REFERENCIADOR = nf.CODIGO AND (nfr.NUMERO_NF LIKE :texto OR ccr.NOME LIKE :texto OR nfr.CODIGO_CLI_FOR LIKE :texto)))`);
	}
	return { sql: c.join(' AND '), params: p };
}

/** Condições do saldo anterior (getSaldoAnterior do desktop). */
function condicoesSaldoAnterior(f, { filiais = null } = {}) {
	const c = ["ls.TIPO_MOVIMENTO IN ('CREDITO', 'DEBITO')", `${COLUNAS_DATA[f.data].anterior} < :de`];
	if (condicaoFiliais(filiais)) c.push(condicaoFiliais(filiais, 'COALESCE(ls.EMPRESA_ID, 0)'));
	const p = { de: f.de };
	if (f.empresa) { c.push('COALESCE(ls.EMPRESA_ID, 0) = :empresa'); p.empresa = f.empresa; }
	if (f.cliente) { c.push('ls.CLIENTE_ID = :cliente'); p.cliente = f.cliente; }
	if (f.vendedor) { c.push('ls.USUARIO_VENDEDOR_ID = :vendedor'); p.vendedor = f.vendedor; }
	return { sql: c.join(' AND '), params: p };
}

const ordem = (f) => `${COLUNAS_DATA[f.data].ordem}, ls.ID`;

/** Efeito no saldo: o crédito soma e o débito subtrai. */
const efeito = (movimento, v) => r2(movimento === 'DEBITO' ? -Math.abs(v) : Math.abs(v));

/** Saldo (quantidade) depois de cada linha e os totais de quantidade e valor de créditos e débitos. */
function saldoCorrido(saldoAnterior, linhas) {
	let saldo = r2(saldoAnterior);
	const tot = { qtd_creditos: 0, qtd_debitos: 0, valor_creditos: 0, valor_debitos: 0 };
	const saldos = linhas.map((l) => {
		const credito = l.movimento !== 'DEBITO';
		tot[credito ? 'qtd_creditos' : 'qtd_debitos'] += Math.abs(Number(l.quantidade) || 0);
		tot[credito ? 'valor_creditos' : 'valor_debitos'] += Math.abs(Number(l.valor) || 0);
		saldo = r2(saldo + efeito(l.movimento, Number(l.quantidade) || 0));
		return saldo;
	});
	return { saldos, ...Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, r2(v)])), final: saldo };
}

/**
 * Relatório por cliente (chamado 52350): as linhas já vêm na ordem do nome do cliente e da data; cada cliente tem o
 * seu saldo anterior e o seu saldo corrido. `anteriores` é um Map código do cliente → saldo anterior.
 * Devolve { saldos (um por linha, na ordem recebida), grupos: [{ cliente, nome, linhas, saldo_anterior, totais }] }.
 */
function saldoPorCliente(linhas, anteriores = new Map()) {
	const grupos = [];
	const saldos = [];
	let inicio = 0;
	while (inicio < linhas.length) {
		const cliente = Number(linhas[inicio].cliente) || 0;
		let fim = inicio;
		while (fim < linhas.length && (Number(linhas[fim].cliente) || 0) === cliente) fim += 1;
		const anterior = r2(anteriores.get(cliente) || 0);
		const { saldos: doCliente, final, ...totais } = saldoCorrido(anterior, linhas.slice(inicio, fim));
		saldos.push(...doCliente);
		grupos.push({ cliente, nome: linhas[inicio].cliente_nome || '', linhas: fim - inicio, saldo_anterior: anterior, ...totais, saldo_final: final });
		inicio = fim;
	}
	return { saldos, grupos };
}

const ehDireto = (l) => l.tipo_documento === t.LANCAMENTO_DIRETO;

/**
 * O que o lançamento permite (como os botões e o menu do desktop): só o lançamento direto é alterado, excluído ou
 * aceito; alterar e alterar o vencimento não valem com título baixado; excluir só antes do aceite. Diferença de
 * propósito: com título (conta a pagar/receber) vinculado, alterar e excluir são recusados (o desktop excluía o título
 * para alterar, e a exclusão da conta a receber apagava a conta a PAGAR de mesmo código; ao excluir o lançamento,
 * deixava o título apontando para um lançamento que não existe mais).
 */
function situacao(l) {
	const direto = ehDireto(l);
	const aceito = l.aceite === 'S';
	const titulos = Number(l.titulos) || 0;
	const baixado = Number(l.titulos_baixados) > 0;
	return {
		alterar: direto && !titulos,
		excluir: direto && !aceito && !titulos,
		alterar_vencimento: !baixado,
		aceitar: direto && !aceito,
		estornar_aceite: direto && aceito,
	};
}

/** Por que a ação não vale para o lançamento, ou ''. */
function motivoRecusa(acao, l) {
	if (situacao(l)[acao]) return '';
	if (acao === 'alterar_vencimento') return 'O lançamento tem pagamento ou recebimento baixado.';
	if (!ehDireto(l)) return 'Só lançamentos diretos.';
	if ((acao === 'alterar' || acao === 'excluir') && Number(l.titulos)) {
		return `O lançamento tem ${Number(l.titulos_baixados) ? 'título baixado' : 'conta a pagar/receber'} no financeiro: ${Number(l.titulos_baixados) ? 'não pode ser mudado' : 'exclua o título no financeiro antes'}.`;
	}
	if (acao === 'excluir' || acao === 'aceitar') return 'O lançamento já foi aceito.';
	return 'O lançamento ainda não foi aceito.';
}

/**
 * Dados do lançamento direto com as obrigatoriedades do desktop: empresa, descrição, débito/crédito, valor e
 * quantidade maiores que zero, cliente, data do lançamento e vencimento. Gravado sem aceite, como o desktop.
 */
function normalizarLancamento(d = {}) {
	const valor = valorReais(d.valor);
	const quantidade = valorReais(d.quantidade);
	const cotacao = valorReais(d.valor_cotacao);
	const l = {
		empresa: inteiro(d.empresa), cliente: inteiro(d.cliente), vendedor: inteiro(d.vendedor),
		movimento: texto(d.movimento).toUpperCase(), valor: r2(valor), quantidade: r2(quantidade),
		valor_cotacao: Number.isFinite(cotacao) && cotacao > 0 ? r2(cotacao) : 0,
		utilizar_cotacao: !['N', 'n', '0', 'false', false].includes(d.utilizar_cotacao),
		data: dataIso(d.data), vencimento: dataIso(d.vencimento),
		descricao: texto(d.descricao), observacao: texto(d.observacao),
	};
	const faltas = [];
	if (!l.empresa) faltas.push('a empresa');
	if (!l.descricao) faltas.push('a descrição');
	if (!t.MOVIMENTOS[l.movimento]) faltas.push('débito ou crédito');
	if (!(valor > 0)) faltas.push('o valor (maior que zero)');
	if (!(quantidade > 0)) faltas.push('a quantidade (maior que zero)');
	if (!l.cliente) faltas.push('o cliente');
	if (!l.data) faltas.push('a data do lançamento');
	if (!l.vencimento) faltas.push('o vencimento');
	exigir(!faltas.length, `Informe ${faltas.join(', ')}.`);
	exigir(l.descricao.length <= 255, 'A descrição tem no máximo 255 caracteres.');
	exigir(l.observacao.length <= 5000, 'A observação tem no máximo 5.000 caracteres.');
	exigir(valor <= t.MAXIMO_LANCAMENTO && quantidade <= t.MAXIMO_LANCAMENTO, 'O valor ou a quantidade é maior que o permitido.');
	return l;
}

/** Códigos de uma seleção (sem repetidos, até 500). */
function codigos(v) {
	const ids = [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter(Boolean))];
	exigir(ids.length, 'Selecione ao menos um lançamento.');
	exigir(ids.length <= 500, 'Selecione no máximo 500 lançamentos de cada vez.');
	return ids;
}

/** Ordem da lista: só pela data (asc é a do desktop); o saldo é sempre cronológico. */
function direcao(q = {}) {
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		return o && o.ordem === 'desc' ? 'desc' : 'asc';
	} catch (e) { return 'asc'; }
}

module.exports = {
	normalizarFiltros, condicaoFiliais, filialLiberada, condicoes, condicoesSaldoAnterior, ordem, efeito, saldoCorrido, saldoPorCliente, situacao, motivoRecusa, normalizarLancamento,
	codigos, direcao, erro, ehDireto, dataIso,
};
