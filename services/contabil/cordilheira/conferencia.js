const { MAX_HISTORICO, MAX_SEQUENCIA, MAX_CONTA, MAX_CODIGO_HISTORICO, centavos, limparHistorico } = require('./leiaute');

/*
 * Conferência dos lançamentos antes de gerar o arquivo do Cordilheira (decisões 5, 6 e 10), sem banco.
 *   erros   impedem a geração: conta ausente, sem código do Cordilheira, com letra ou com mais de 6 posições; código de
 *           histórico com letra ou com mais de 3; valor negativo; arquivo com mais de 99.999 linhas;
 *   avisos  só informam: histórico sem código (sai 000), texto cortado em 125 posições, valor zerado e lançamento que já
 *           foi enviado em outro lote.
 * Cada problema traz o tipo, a mensagem, a quantidade de lançamentos e, nas contas e nos históricos, o cadastro a abrir.
 */

const LIMITE_EXEMPLOS = 10;
const vazio = (v) => { const t = String(v ?? '').trim(); return !t || /^0+$/.test(t); };

/** Problema do código do Cordilheira: 'sem_codigo', 'invalido' (letra) ou 'grande'; null se serve. */
function problemaDoCodigo(codigo, maximo) {
	if (vazio(codigo)) return 'sem_codigo';
	const t = String(codigo).trim();
	if (!/^\d+$/.test(t)) return 'invalido';
	return Number(t) > maximo ? 'grande' : null;
}

const MOTIVO = {
	sem_codigo: () => 'está sem o código do Cordilheira',
	invalido: (codigo) => `tem o código do Cordilheira "${codigo}", que não é um número`,
	grande: (codigo, tamanho) => `tem o código do Cordilheira "${codigo}", maior que as ${tamanho} posições do arquivo`,
};
const nomeDe = (r) => [r.cod_contabil || r.id, r.nome].filter(Boolean).join(' - ');

function conferir(lancamentos) {
	const erros = [];
	const avisos = [];
	const cadastros = new Map();
	const grupos = { sem_debito: [], sem_credito: [], negativo: [], zerado: [], cortado: [], ja_enviado: [] };
	let linhas = 0;

	const cadastro = (lista, chave, dados, mensagem, id) => {
		if (!cadastros.has(chave)) {
			const item = { ...dados, mensagem, qtd: 0, lancamentos: [] };
			cadastros.set(chave, item);
			lista.push(item);
		}
		const item = cadastros.get(chave);
		if (item.ultimo !== id) item.qtd += 1;
		item.ultimo = id;
		if (item.lancamentos.length < LIMITE_EXEMPLOS && !item.lancamentos.includes(id)) item.lancamentos.push(id);
	};

	for (const l of lancamentos) {
		for (const [lado, conta] of [['debito', l.conta_debito], ['credito', l.conta_credito]]) {
			if (!conta || !(conta.id > 0)) {
				grupos[`sem_${lado}`].push(l.id);
				continue;
			}
			const problema = problemaDoCodigo(conta.codigo, MAX_CONTA);
			if (problema) {
				cadastro(erros, `conta:${conta.id}`, { tipo: `conta_${problema}`, cadastro: 'plano_contabil', codigo: conta.id },
					`A conta ${nomeDe(conta)} ${MOTIVO[problema](String(conta.codigo).trim(), 6)}.`, l.id);
			}
		}
		const h = l.historico_padrao;
		if (h && h.id > 0) {
			const problema = problemaDoCodigo(h.codigo, MAX_CODIGO_HISTORICO);
			if (problema) {
				cadastro(problema === 'sem_codigo' ? avisos : erros, `historico:${h.id}`,
					{ tipo: `historico_${problema}`, cadastro: 'contabil_historico', codigo: h.id },
					`O histórico ${nomeDe(h)} ${MOTIVO[problema](String(h.codigo).trim(), 3)}${problema === 'sem_codigo' ? ' e vai como 000' : ''}.`, l.id);
			}
		}
		const valor = centavos(l.valor);
		if (valor < 0) grupos.negativo.push(l.id);
		if (valor === 0) grupos.zerado.push(l.id);
		const tamanho = limparHistorico(l.historico).length;
		if (tamanho > MAX_HISTORICO) grupos.cortado.push(l.id);
		if (l.lote_anterior) grupos.ja_enviado.push(l);
		linhas += 1 + (tamanho > 25 ? 1 : 0) + (tamanho > 75 ? 1 : 0);
	}

	const grupo = (lista, tipo, ids, mensagem) => {
		if (ids.length) lista.push({ tipo, mensagem: mensagem(ids.length), qtd: ids.length, lancamentos: ids.slice(0, LIMITE_EXEMPLOS) });
	};
	const n = (qtd) => `${qtd.toLocaleString('pt-BR')} ${qtd === 1 ? 'lançamento' : 'lançamentos'}`;
	grupo(erros, 'sem_conta_debito', grupos.sem_debito, (q) => `${n(q)} sem a conta a débito.`);
	grupo(erros, 'sem_conta_credito', grupos.sem_credito, (q) => `${n(q)} sem a conta a crédito.`);
	grupo(erros, 'valor_negativo', grupos.negativo, (q) => `${n(q)} com valor negativo.`);
	if (linhas > MAX_SEQUENCIA) {
		erros.push({ tipo: 'arquivo_grande', mensagem: `O arquivo teria ${linhas.toLocaleString('pt-BR')} linhas e o Cordilheira aceita até ${MAX_SEQUENCIA.toLocaleString('pt-BR')}. Divida o período.`, qtd: linhas, lancamentos: [] });
	}
	grupo(avisos, 'valor_zerado', grupos.zerado, (q) => `${n(q)} com valor zerado.`);
	grupo(avisos, 'historico_cortado', grupos.cortado, (q) => `${n(q)} com histórico acima de ${MAX_HISTORICO} posições: o que passa disso não vai no arquivo.`);
	const porLote = new Map();
	for (const l of grupos.ja_enviado) {
		if (!porLote.has(l.lote_anterior)) porLote.set(l.lote_anterior, []);
		porLote.get(l.lote_anterior).push(l.id);
	}
	for (const [lote, ids] of [...porLote].sort((a, b) => a[0] - b[0])) {
		avisos.push({ tipo: 'ja_enviado', lote, qtd: ids.length, lancamentos: ids.slice(0, LIMITE_EXEMPLOS), mensagem: `${n(ids.length)} já ${ids.length === 1 ? 'enviado' : 'enviados'} no lote ${lote} e ${ids.length === 1 ? 'alterado' : 'alterados'} depois. Confira no Cordilheira para não lançar duas vezes.` });
	}
	for (const item of cadastros.values()) delete item.ultimo;
	return { erros, avisos, linhas: linhas + 1 };
}

module.exports = { conferir, problemaDoCodigo };
