/*
 * Painel do escritório (docs/contador/01_decisoes.md, etapa 7): regras puras, sem banco. Uma linha por empresa (filial) em que o
 * usuário é contador. Nenhum valor em dinheiro sai daqui: só situações, contagens e datas.
 */

const DIAS_PROXIMO = 5;
const LEITURAS = ['OK', 'SEM_ACESSO', 'ENTRAR', 'ERRO'];
const SITUACOES = ['OK', 'PENDENTE', 'ATENCAO', 'ANDAMENTO', 'NEUTRO'];
const BLOCOS = ['documentos', 'sped_fiscal', 'sped_contribuicoes', 'fechamento'];
const FILTROS = { ESPERANDO: 'esperando', PRAZO: 'prazo', SPED: 'sped' };
const MENSAGENS = {
	SEM_ACESSO: 'O seu acesso a esta empresa está bloqueado ou venceu. Peça à empresa para renovar.',
	ENTRAR: 'Entre na empresa para ver: o servidor dela ainda não envia dados para o painel.',
	FORA: 'O servidor desta empresa não respondeu. Tente atualizar em instantes.',
	ERRO: 'Não foi possível ler esta empresa agora. Tente atualizar em instantes.',
};

const n = (v) => Number(v) || 0;
const plural = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;
const semAcento = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const texto = (v, max = 200) => (v === null || v === undefined ? '' : String(v).slice(0, max));
const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);

const bloqueado = (b) => ({ bloqueado: true, codigo: texto(b.codigo, 10) });
/** Só a situação, o texto e a geração do SPED: os totais em dinheiro do bloco de documentos ficam de fora. */
function bloco(b) {
	if (!b) return null;
	if (b.bloqueado) return bloqueado(b);
	return { situacao: SITUACOES.includes(b.situacao) ? b.situacao : 'NEUTRO', situacao_nome: texto(b.situacao_nome, 40), texto: texto(b.texto), ...(n(b.id) ? { id: n(b.id) } : {}) };
}
const contagem = (b, campos) => {
	if (!b) return null;
	return b.bloqueado ? bloqueado(b) : Object.fromEntries(campos.map((c) => [c, n(b[c])]));
};
const prazo = (p) => (p && data(p.data) ? { chave: texto(p.chave, 30), titulo: texto(p.titulo, 80), data: data(p.data), faltam: n(p.faltam) } : null);

/** Próximo prazo ainda não cumprido e as guias do mês. verGuias: o usuário tem a 1076.01. */
function resumoPrazos(prazos, verGuias) {
	const proximo = prazo(prazos.find((p) => !p.feito && p.data && p.faltam >= 0));
	if (!verGuias) return { proximo, guias: { bloqueado: true, codigo: '1076.01' } };
	const comGuia = prazos.filter((p) => p.tipo_guia && p.data);
	const abertas = prazos.filter((p) => p.guia && p.guia.situacao !== 'PAGA');
	return {
		proximo,
		guias: { nao_enviadas: comGuia.filter((p) => !p.guia).length, nao_pagas: abertas.length, vencidas: abertas.filter((p) => p.data && p.faltam < 0).length },
	};
}

const spedAGerar = (b) => !!b && !b.bloqueado && ((b.situacao === 'PENDENTE' && !b.id) || b.situacao === 'ATENCAO');

/** Motivos para a linha vir primeiro e as marcas dos filtros rápidos, calculados sobre a linha já limpa. */
function avaliar(l) {
	if (l.leitura !== 'OK') return { ...l, motivos: [], atencao: false, marcas: { esperando: false, prazo: false, sped: false } };
	const { blocos, guias, pendencias, validades, proximo_prazo: p } = l;
	const motivos = [];
	const esperando = n(pendencias && pendencias.esperando);
	const perto = !!p && p.faltam <= DIAS_PROXIMO;
	if (esperando) motivos.push(plural(esperando, 'pendência esperando você', 'pendências esperando você'));
	if (perto) motivos.push(`${p.titulo}: ${p.faltam === 0 ? 'vence hoje' : p.faltam === 1 ? 'vence amanhã' : `vence em ${p.faltam} dias`}`);
	if (n(guias && guias.vencidas)) motivos.push(plural(guias.vencidas, 'guia vencida sem pagamento', 'guias vencidas sem pagamento'));
	if (blocos.documentos && blocos.documentos.situacao === 'ATENCAO') motivos.push(blocos.documentos.texto);
	if (blocos.sped_fiscal && blocos.sped_fiscal.situacao === 'ATENCAO') motivos.push('SPED Fiscal com erro');
	if (blocos.sped_contribuicoes && blocos.sped_contribuicoes.situacao === 'ATENCAO') motivos.push('SPED PIS/COFINS com erro');
	if (n(validades && validades.vencidos)) motivos.push(plural(validades.vencidos, 'documento vencido', 'documentos vencidos'));
	return { ...l, motivos, atencao: motivos.length > 0, marcas: { esperando: esperando > 0, prazo: perto, sped: spedAGerar(blocos.sped_fiscal) || spedAGerar(blocos.sped_contribuicoes) } };
}

/**
 * Linha do painel. cnpj: o da entrada no cliente (lista da Xkey). Serve também para o que vem da API de um cliente com servidor
 * próprio: só os campos conhecidos passam, no tipo certo.
 */
function linha(d) {
	const leitura = LEITURAS.includes(d.leitura) ? d.leitura : 'ERRO';
	const base = { cnpj: texto(d.cnpj, 14), cliente: texto(d.cliente, 120), servidor_proprio: d.servidor_proprio === true, leitura };
	if (leitura !== 'OK') return avaliar({ ...base, filial: null, nome: base.cliente, mensagem: texto(d.mensagem) || MENSAGENS[leitura] });
	const e = d.empresa || d;
	return avaliar({
		...base, filial: n(e.filial), nome: texto(e.nome, 120) || base.cliente, cnpj_empresa: texto(e.cnpj_empresa, 20), uf: texto(e.uf, 2), simples: e.simples === true, acesso_ate: data(d.acesso_ate),
		blocos: Object.fromEntries(BLOCOS.map((c) => [c, bloco((d.blocos || {})[c])])),
		proximo_prazo: prazo(d.proximo_prazo),
		guias: contagem(d.guias, ['nao_enviadas', 'nao_pagas', 'vencidas']),
		pendencias: contagem(d.pendencias, ['esperando']),
		validades: contagem(d.validades, ['a_vencer', 'vencidos']),
	});
}

/** Primeiro quem precisa de atenção, depois quem não pôde ser lido, depois os demais; em cada grupo, o prazo mais próximo e o nome. */
function ordenar(linhas) {
	const grupo = (l) => (l.atencao ? 0 : l.leitura !== 'OK' ? 1 : 2);
	const quando = (l) => (l.proximo_prazo ? l.proximo_prazo.data : '9999');
	return [...linhas].sort((a, b) => grupo(a) - grupo(b) || quando(a).localeCompare(quando(b)) || a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }) || n(a.filial) - n(b.filial));
}

function filtrar(linhas, { texto: busca = '', filtro = '' } = {}) {
	const t = semAcento(busca).trim();
	const codigo = t.replace(/[^a-z0-9]/g, '');
	const marca = FILTROS[String(filtro).toUpperCase()];
	return linhas.filter((l) => {
		if (marca && !l.marcas[marca]) return false;
		if (!t) return true;
		return semAcento(`${l.nome} ${l.cliente}`).includes(t) || (codigo.length >= 3 && [l.cnpj, l.cnpj_empresa].some((c) => String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(codigo)));
	});
}

const resumo = (linhas) => {
	const q = (f) => linhas.filter(f).length;
	return { total: linhas.length, atencao: q((l) => l.atencao), esperando: q((l) => l.marcas.esperando), prazo: q((l) => l.marcas.prazo), sped: q((l) => l.marcas.sped), sem_leitura: q((l) => l.leitura !== 'OK') };
};

module.exports = { DIAS_PROXIMO, FILTROS, MENSAGENS, resumoPrazos, linha, ordenar, filtrar, resumo };
