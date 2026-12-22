/*
 * Monitor interno da CBS — regras puras (docs/fiscal/monitor_cbs.md, decisões 6, 7, 8 e 11).
 *
 * Recebe o que a leitura técnica de cada empresa trouxe (leitura.js) e decide a situação, os motivos, a instabilidade
 * da Receita e o quadro dos formatos novos. Nada aqui consulta banco: tudo testável com objetos simples.
 */

const SITUACOES = {
	ACAO_XKEY: 'Ação da MaestriaTech', ACAO_CLIENTE: 'Ação do cliente', OK: 'OK', NAO_USA: 'Não usa',
	NAO_MONITORADA: 'Servidor próprio: não monitorada', ERRO: 'Não foi possível ler',
};
// Ordem da lista: o que pede ação primeiro
const ORDEM = ['ACAO_XKEY', 'ERRO', 'ACAO_CLIENTE', 'OK', 'NAO_MONITORADA', 'NAO_USA'];
const CREDENCIAIS = { SEM: 'Sem credencial', ACEITA: 'Aceita', RECUSADA: 'Recusada', SEM_RESPOSTA: 'Sem resposta', NAO_TESTADA: 'Não testada' };
const APIS = { CREDITOS: 'Créditos', DEBITOS: 'Débitos', PAGAMENTOS: 'Pagamentos', RECOLHIMENTOS: 'Recolhimentos' };
// Onde o formato novo apareceu (cbs_formato_novo.API): as buscas, a situação e a recusa do token
const APIS_FORMATO = { ...APIS, SITUACAO: 'Situação das buscas', TOKEN: 'Chave de acesso (token)' };
// Scripts da CBS que o monitor confere (o rótulo é o nome do arquivo em scripts_banco)
const SCRIPTS = {
	creditos: 'script_creditos_ibscbs', debitos: 'script_debitos_cbs', pagamentos: 'script_pagamentos_cbs',
	darf: 'script_darf_cbs', painel: 'script_painel_cbs', credencial: 'script_credencial_cbs',
};
const DIAS_VALIDADE = 15;
const DIAS_SEM_BUSCA = 6;
// Formato novo conta como "Ação da Xkey" enquanto a Receita continua mandando (última vez nos últimos 30 dias)
const DIAS_FORMATO_RECENTE = 30;
const INSTABILIDADE_MINIMO = 3;
const INSTABILIDADE_PERCENTUAL = 0.3;

const somarDias = (data, n) => {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
};
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** A raiz tem alguma busca registrada (concluída, com falha ou pedida hoje)? */
const temBusca = (raiz) => (raiz.apis || []).some((a) => a.ultima_concluida || a.ultima_falha || a.usadas_hoje > 0 || a.falhas_hoje > 0);
const temCredencial = (raiz) => raiz.credencial && raiz.credencial !== 'SEM';
/** Raiz sem o contrato da Apuração CBS (contratada 'N'; null = não conferido e undefined = leitura antiga contam como contratada). */
const semContrato = (raiz) => raiz.contratada === 'N';

/**
 * Motivo informativo (docs/fiscal/fase3_cbs.md): credencial gravada numa raiz sem o contrato da Apuração CBS. Não muda a
 * situação: as buscas dessa raiz ficam bloqueadas de propósito, e o assunto é comercial (contratar ou tirar a credencial).
 */
const motivosContrato = (raizes, varias) => raizes.filter((r) => semContrato(r) && temCredencial(r))
	.map((r) => (varias ? `Raiz ${r.base}: credencial gravada sem contrato da Apuração CBS` : 'Credencial gravada sem contrato da Apuração CBS'));

/** Motivos de uma raiz que pedem ação do cliente (decisão 6). hoje: 'AAAA-MM-DD'. */
function motivosCliente(raiz, hoje, varias) {
	const p = varias ? `Raiz ${raiz.base}: ` : '';
	const m = [];
	if (!temCredencial(raiz)) {
		if (temBusca(raiz)) m.push(`${p}sem credencial gravada, mas a empresa já usou as buscas da CBS`);
		return m;
	}
	if (raiz.credencial === 'RECUSADA') m.push(`${p}credencial recusada pela Receita`);
	if (raiz.validade && raiz.validade <= somarDias(hoje, DIAS_VALIDADE)) {
		m.push(raiz.validade < hoje ? `${p}credencial venceu em ${dataBr(raiz.validade)}` : `${p}credencial vence em ${dataBr(raiz.validade)}`);
	}
	if (!raiz.agendado) m.push(`${p}busca diária desligada`);
	const atrasadas = (raiz.apis || []).filter((a) => a.dias_sem_busca !== null && a.dias_sem_busca !== undefined && a.dias_sem_busca > DIAS_SEM_BUSCA);
	if (atrasadas.length) m.push(`${p}mais de ${DIAS_SEM_BUSCA} dias sem busca (${atrasadas.map((a) => APIS[a.api] || a.api).join(', ')})`);
	// Credencial gravada há mais de 6 dias e nenhuma busca concluída
	const nunca = (raiz.apis || []).filter((a) => !a.ultima_concluida);
	if (raiz.agendado && raiz.credencial_dias !== null && raiz.credencial_dias !== undefined && raiz.credencial_dias > DIAS_SEM_BUSCA && nunca.length) {
		m.push(`${p}nenhuma busca concluída desde a credencial (${nunca.map((a) => APIS[a.api] || a.api).join(', ')})`);
	}
	return m;
}

/**
 * Situação de uma empresa lida (decisão 6): { situacao, situacao_rotulo, motivos }.
 * e: { script: { faltando: [] }, liberado, raizes, formatos_novos }. Servidor próprio e erro de leitura não passam aqui.
 */
function classificar(e, hoje) {
	const informativos = motivosContrato(e.raizes || [], (e.raizes || []).length > 1);
	const r = classificarSemContrato(e, hoje);
	return informativos.length ? { ...r, motivos: [...r.motivos, ...informativos] } : r;
}

function classificarSemContrato(e, hoje) {
	const xkey = [];
	for (const s of (e.script && e.script.faltando) || []) xkey.push(`Script da CBS faltando: ${s}`);
	const raizes = e.raizes || [];
	if (!e.liberado && raizes.some(temCredencial)) xkey.push('Busca na Receita desligada no servidor (CBS_LIBERADO) com credencial gravada');
	const recentes = (e.formatos_novos || []).filter((f) => f.ultima_vez && String(f.ultima_vez).slice(0, 10) >= somarDias(hoje, -DIAS_FORMATO_RECENTE));
	if (recentes.length) xkey.push(`Formato novo da Receita: ${recentes.slice(0, 3).map((f) => `${APIS_FORMATO[f.api] || f.api} ${f.caminho}`).join('; ')}${recentes.length > 3 ? ` e mais ${recentes.length - 3}` : ''}`);
	if (xkey.length) return resultado('ACAO_XKEY', xkey);
	// Não usa: nenhuma credencial em nenhuma raiz e nenhuma busca registrada
	if (!raizes.some(temCredencial) && !raizes.some(temBusca)) return resultado('NAO_USA', []);
	const varias = raizes.length > 1;
	// Raiz sem contrato não busca na Receita de propósito: busca parada ou desligada nela não é ação do cliente
	const cliente = raizes.filter((r) => !semContrato(r)).flatMap((r) => motivosCliente(r, hoje, varias));
	return cliente.length ? resultado('ACAO_CLIENTE', cliente) : resultado('OK', []);
}

const resultado = (situacao, motivos) => ({ situacao, situacao_rotulo: SITUACOES[situacao], motivos });

/**
 * Instabilidade da Receita (decisão 7): para cada API, quantas empresas monitoradas (lidas: sem servidor próprio e sem
 * erro de leitura) tiveram busca que falhou hoje. Faixa quando ≥ 3 empresas ou ≥ 30% das monitoradas.
 * Devolve [{ api, rotulo, empresas, total }].
 */
function instabilidade(empresas) {
	const monitoradas = (empresas || []).filter((e) => !['NAO_MONITORADA', 'ERRO'].includes(e.situacao));
	const total = monitoradas.length;
	if (!total) return [];
	const saida = [];
	for (const [api, rotulo] of Object.entries(APIS)) {
		const n = monitoradas.filter((e) => (e.raizes || []).some((r) => (r.apis || []).some((a) => a.api === api && a.falhas_hoje > 0))).length;
		if (n && (n >= INSTABILIDADE_MINIMO || n / total >= INSTABILIDADE_PERCENTUAL)) saida.push({ api, rotulo, empresas: n, total });
	}
	return saida;
}

/** Quadro dos formatos novos de todas as empresas (decisão 8): [{ api, caminho, empresas, primeira_vez, ultima_vez }]. */
function formatosAgregados(empresas) {
	const mapa = new Map();
	for (const e of empresas || []) {
		const vistos = new Set();
		for (const f of e.formatos_novos || []) {
			const k = `${f.api}|${f.caminho}`;
			const a = mapa.get(k) || { api: f.api, caminho: f.caminho, empresas: 0, primeira_vez: f.primeira_vez || null, ultima_vez: f.ultima_vez || null };
			if (!vistos.has(k)) { a.empresas += 1; vistos.add(k); }
			if (f.primeira_vez && (!a.primeira_vez || f.primeira_vez < a.primeira_vez)) a.primeira_vez = f.primeira_vez;
			if (f.ultima_vez && (!a.ultima_vez || f.ultima_vez > a.ultima_vez)) a.ultima_vez = f.ultima_vez;
			mapa.set(k, a);
		}
	}
	return [...mapa.values()].sort((a, b) => String(b.ultima_vez || '').localeCompare(String(a.ultima_vez || '')) || b.empresas - a.empresas);
}

function resumo(empresas) {
	const conta = (s) => (empresas || []).filter((e) => e.situacao === s).length;
	return { acao_xkey: conta('ACAO_XKEY'), acao_cliente: conta('ACAO_CLIENTE'), ok: conta('OK'), nao_usa: conta('NAO_USA'), nao_monitorada: conta('NAO_MONITORADA'), erro: conta('ERRO') };
}

const ordenar = (lista) => [...lista].sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao)
	|| String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR', { sensitivity: 'base' }));

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Filtros da lista (decisão 11): texto no nome, no CNPJ (com ou sem máscara) ou no prefixo; situação (uma ou várias, por vírgula). */
function filtrar(lista, { texto = '', situacao = '', contratada = '' } = {}) {
	const t = semAcento(String(texto || '').trim());
	const digitos = t.replace(/[^0-9a-z]/g, '');
	const contrato = String(contratada || '').trim().toUpperCase();
	const situacoes = String(situacao || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => SITUACOES[s]);
	return lista.filter((e) => {
		if (situacoes.length && !situacoes.includes(e.situacao)) return false;
		// contratada=N: empresas com alguma raiz sem contrato da Apuração CBS (fase 3)
		if (contrato === 'N' && !(e.raizes || []).some((r) => r && r.contratada === 'N')) return false;
		if (!t) return true;
		return semAcento(e.nome).includes(t) || semAcento(e.prefixo).includes(t) || (digitos && semAcento(e.cnpj).replace(/[^0-9a-z]/g, '').includes(digitos));
	});
}

/** Linhas da exportação (XLSX/CSV): uma por empresa, só dados técnicos. */
const COLUNAS = ['CNPJ', 'Empresa', 'Prefixo', 'Situação', 'Motivos', 'Scripts faltando', 'Busca liberada no servidor', 'Credenciais', 'Últimas buscas', 'Semáforo do painel',
	'Apuração CBS contratada', 'Documentos mês anterior', 'Documentos mês atual'];
const CONTRATO = { S: 'Sim', N: 'Não' };
/**
 * Colunas por raiz (fase 3): com uma raiz, o valor direto (número nos documentos, para somar na planilha); com várias,
 * "raiz: valor" separados por " | ". Documentos = créditos + débitos da CBS que a Receita devolveu no mês de apuração.
 */
function porRaiz(raizes, valor) {
	if (!raizes || !raizes.length) return '';
	if (raizes.length === 1) return valor(raizes[0]);
	return raizes.map((r) => `${r.base}: ${valor(r)}`).join(' | ');
}
const contratoTexto = (r) => (r.contratada === null || r.contratada === undefined ? 'Não conferido' : CONTRATO[r.contratada] || r.contratada);
const documentosDo = (mes) => (r) => (r.documentos && r.documentos[mes] ? Number(r.documentos[mes].quantidade) || 0 : '');
function linhasExportacao(lista) {
	return lista.map((e) => [
		e.cnpj || '', e.nome || '', e.prefixo || '', e.situacao_rotulo || SITUACOES[e.situacao] || '', (e.motivos || []).join('; '),
		((e.script && e.script.faltando) || []).join(', '), e.liberado === null || e.liberado === undefined ? '' : (e.liberado ? 'Sim' : 'Não'),
		(e.raizes || []).map((r) => `${r.base}: ${CREDENCIAIS[r.credencial] || r.credencial}${r.validade ? `, validade ${dataBr(r.validade)}` : ''}, ${r.ambiente === 'PRODUCAO' ? 'Produção' : 'Produção restrita'}, busca diária ${r.agendado ? 'ligada' : 'desligada'}`).join(' | '),
		(e.raizes || []).map((r) => `${r.base}: ${(r.apis || []).map((a) => `${APIS[a.api] || a.api} ${a.ultima_concluida ? dataBr(a.ultima_concluida) : 'nunca'}`).join(', ')}`).join(' | '),
		e.semaforo ? `${e.semaforo.criticos} crítico(s), ${e.semaforo.atencao} em atenção, ${e.semaforo.em_dia} em dia` : '',
		porRaiz(e.raizes, contratoTexto), porRaiz(e.raizes, documentosDo('mes_anterior')), porRaiz(e.raizes, documentosDo('mes_atual')),
	]);
}

module.exports = {
	SITUACOES, CREDENCIAIS, APIS, SCRIPTS, DIAS_VALIDADE, DIAS_SEM_BUSCA, DIAS_FORMATO_RECENTE, INSTABILIDADE_MINIMO, INSTABILIDADE_PERCENTUAL, COLUNAS,
	classificar, motivosCliente, motivosContrato, semContrato, instabilidade, formatosAgregados, resumo, ordenar, filtrar, linhasExportacao, temBusca, temCredencial, somarDias, plural,
};
