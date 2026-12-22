const base = require('./solicitacao_compra');

/*
 * Regras da solicitação de serviço (Compras > Solicitações de compra, tipo do item "Serviço"), sem acesso ao banco —
 * usadas por controllers/compra/solicitacao_servico.js, solicitacao_compra*.js e cotacao_compra*.js; testadas em
 * test/compra/solicitacao_servico.test.js.
 *
 * Tabela principal.solic_servico (só do SAX Web, scripts_banco/script_solicitacao_servico.sql). Mesmo fluxo da de
 * produto (W aguardando → cotação → A atendida pela cotação, ou A/R à mão; mesmas permissões 343), com:
 *   - serviço do cadastro (cad_serv) ou descrição livre (SERVICO = 0): a livre não vai para a cotação enquanto não for
 *     associada ao cadastro (ação "Associar ao cadastro");
 *   - escopo obrigatório, quantidade com 2 casas (ser_comp é decimal(10,2)), unidade só informativa (o serviço não tem
 *     unidade no desktop), local, setor e centro de custo opcionais e data desejada;
 *   - ligação com a cotação por COTACAO + SERVICO (o desktop regrava ser_cota a cada gravação da cotação).
 *
 * Na tela as duas tabelas aparecem juntas: a chave tipada "P-123" (produto) / "S-12" (serviço) evita confundir os
 * códigos, que se repetem entre as tabelas. O número exibido é o puro para produto e "S-12" para serviço. A solicitação
 * de produto sem cadastro (tabela solic_compra_sem_cadastro, decisões de 18/11/2026) é "N-12".
 *
 * Desde 18/11/2026 a solicitação de serviço sem cadastro (SERVICO = 0) também pode ir para a cotação, como item sem
 * cadastro de serviço (docs/compras/item_sem_cadastro.md): bloqueioCotacao(s, { semCadastro: true }) deixa passar.
 */

const UNIDADES = ['UN', 'H', 'DIA', 'M²', 'M', 'VB'];
const MAX_QUANTIDADE = 99999999.99; // ser_comp.QUANTIDADE decimal(10,2)
const MIN_ESCOPO = 20;
const MAX_ESCOPO = 5000;
const MAX_DESCRICAO = 255;
const MAX_LOCAL = 255;
const MAX_UNIDADE = 10;
const MAX_OBSERVACAO = 2000;
const LIMITE_ANEXOS = 5;
const MAX_ANEXO = 5 * 1024 * 1024;
const TIPOS_ANEXO = {
	pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
	doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	txt: 'text/plain', csv: 'text/csv', dwg: 'application/acad', zip: 'application/zip',
};

const { numero, inteiro, dataValida, dataBr, SITUACOES } = base;
const texto = (v) => String(v ?? '').replace(/\r\n/g, '\n').trim();

/** "S-12" / "P-5" / "N-3" (produto sem cadastro) / 5 (número puro = produto) -> { tipo, codigo }; inválida -> null. */
function lerChave(v) {
	if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? { tipo: 'P', codigo: v } : null;
	const t = String(v ?? '').trim().toUpperCase();
	const m = t.match(/^(?:([PSN])-?)?(\d+)$/);
	if (!m) return null;
	const codigo = parseInt(m[2], 10);
	return codigo > 0 ? { tipo: m[1] || 'P', codigo } : null;
}
const chave = (tipo, codigo) => `${tipo === 'S' || tipo === 'N' ? tipo : 'P'}-${Number(codigo)}`;
/** Número exibido ao usuário: o puro para produto (como o desktop), "S-12" para serviço e "N-12" para produto sem cadastro. */
const numeroExibido = (tipo, codigo) => (tipo === 'S' || tipo === 'N' ? `${tipo}-${Number(codigo)}` : String(Number(codigo)));

/** Separa uma lista de chaves em { P: [códigos], S: [códigos], N: [códigos], invalidas: [] }, sem repetidos. */
function separarChaves(lista) {
	const r = { P: [], S: [], N: [], invalidas: [] };
	for (const v of Array.isArray(lista) ? lista : []) {
		const c = lerChave(v);
		if (!c) { r.invalidas.push(v); continue; }
		if (!r[c.tipo].includes(c.codigo)) r[c.tipo].push(c.codigo);
	}
	return r;
}

/** Unidade informativa: as da lista ou um texto curto ("M2" vira "M²"). */
function normalizarUnidade(v) {
	const t = texto(v).replace(/^m2$/i, 'M²');
	const igual = UNIDADES.find((u) => u.toLowerCase() === t.toLowerCase());
	return igual || t;
}

/**
 * Valida um serviço da solicitação. `bruto` = { servico, descricao_livre, quantidade, unidade, escopo, local_execucao,
 * setor, centro_custo, data_desejada, observacao }; `servico` = cadastro lido ({ codigo, descricao, ativo }) ou null;
 * opções: rotulo, hoje (AAAA-MM-DD), servicoAtual (código já gravado: inativo continua aceito), dataAtual (data já
 * gravada: passada continua aceita). Devolve { erros, item }.
 */
function validarServico(bruto, servico, { rotulo = 'Serviço', hoje = '', servicoAtual = 0, dataAtual = '' } = {}) {
	const erros = [];
	const b = bruto || {};
	const codigo = inteiro(b.servico);
	const livre = texto(b.descricao_livre).replace(/\s+/g, ' ');
	const quantidade = numero(b.quantidade);
	const unidade = normalizarUnidade(b.unidade);
	const escopo = texto(b.escopo);
	const local = texto(b.local_execucao).replace(/\s+/g, ' ');
	const data = String(b.data_desejada || '').trim();
	const observacao = texto(b.observacao);

	if (!codigo && !livre) erros.push(`${rotulo}: escolha o serviço ou descreva o que precisa (quando não achar no cadastro).`);
	if (codigo) {
		if (!servico) erros.push(`${rotulo}: serviço ${codigo} não encontrado.`);
		else if (servico.ativo === 'N' && codigo !== Number(servicoAtual)) erros.push(`${rotulo}: o serviço ${codigo} - ${servico.descricao} está inativo.`);
	}
	if (livre.length > MAX_DESCRICAO) erros.push(`${rotulo}: descrição com até ${MAX_DESCRICAO} caracteres.`);
	if (!Number.isFinite(quantidade) || quantidade <= 0) erros.push(`${rotulo}: informe a quantidade (maior que zero).`);
	else if (quantidade > MAX_QUANTIDADE) erros.push(`${rotulo}: quantidade acima do limite.`);
	else if (Math.abs(quantidade * 100 - Math.round(quantidade * 100)) > 1e-6) erros.push(`${rotulo}: a quantidade do serviço aceita até 2 casas decimais.`);
	if (unidade.length > MAX_UNIDADE) erros.push(`${rotulo}: unidade com até ${MAX_UNIDADE} caracteres.`);
	if (!escopo) erros.push(`${rotulo}: descreva o escopo (o que deve ser feito).`);
	else if (escopo.length < MIN_ESCOPO) erros.push(`${rotulo}: o escopo precisa de pelo menos ${MIN_ESCOPO} caracteres, para o fornecedor entender o serviço.`);
	else if (escopo.length > MAX_ESCOPO) erros.push(`${rotulo}: escopo com até ${MAX_ESCOPO} caracteres.`);
	if (local.length > MAX_LOCAL) erros.push(`${rotulo}: local de execução com até ${MAX_LOCAL} caracteres.`);
	if (data && !dataValida(data)) erros.push(`${rotulo}: data desejada inválida.`);
	else if (data && hoje && data < hoje && data !== dataAtual) erros.push(`${rotulo}: a data desejada não pode ser anterior a hoje.`);
	if (observacao.length > MAX_OBSERVACAO) erros.push(`${rotulo}: observação com até ${MAX_OBSERVACAO} caracteres.`);

	return {
		erros,
		item: {
			servico: codigo,
			descricao_livre: livre.slice(0, MAX_DESCRICAO),
			quantidade: Number.isFinite(quantidade) ? Math.round(quantidade * 100) / 100 : 0,
			unidade: unidade.slice(0, MAX_UNIDADE),
			escopo,
			local_execucao: local.slice(0, MAX_LOCAL),
			setor: inteiro(b.setor),
			centro_custo: inteiro(b.centro_custo),
			data_desejada: dataValida(data) || null,
			observacao,
		},
	};
}

/**
 * Anexos novos do corpo: [{ nome, tipo, conteudo (base64 ou data URL), enviar_fornecedor }]. `existentes` = quantos
 * já há na solicitação. Devolve { erros, anexos: [{ nome, tipo, tamanho, conteudo: Buffer, enviar }] }.
 */
function lerAnexos(lista, { existentes = 0, rotulo = 'Anexos' } = {}) {
	const erros = [];
	const anexos = [];
	const brutos = Array.isArray(lista) ? lista : [];
	if (existentes + brutos.length > LIMITE_ANEXOS) erros.push(`${rotulo}: até ${LIMITE_ANEXOS} arquivos por solicitação.`);
	for (const a of brutos.slice(0, LIMITE_ANEXOS)) {
		const nome = texto(a && a.nome).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 150) || 'anexo';
		const ext = (nome.match(/\.([a-z0-9]{1,5})$/i) || [])[1];
		const tipo = ext ? TIPOS_ANEXO[ext.toLowerCase()] : null;
		if (!tipo) { erros.push(`${rotulo}: o arquivo ${nome} não é de um tipo aceito (PDF, imagem, Word, Excel, texto, DWG ou ZIP).`); continue; }
		let conteudo = null;
		try { conteudo = Buffer.from(String((a && a.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
		if (!conteudo || !conteudo.length) { erros.push(`${rotulo}: o arquivo ${nome} está vazio.`); continue; }
		if (conteudo.length > MAX_ANEXO) { erros.push(`${rotulo}: o arquivo ${nome} passa de 5 MB.`); continue; }
		anexos.push({ nome, tipo, tamanho: conteudo.length, conteudo, enviar: a && (a.enviar_fornecedor === true || a.enviar_fornecedor === 'S') ? 'S' : 'N' });
	}
	return { erros, anexos };
}

/**
 * Só aguardando, sem cotação e com serviço do cadastro pode ir para a cotação como serviço. Com `semCadastro`, a de
 * descrição livre também passa (vai como item sem cadastro de serviço). Devolve o motivo ou ''.
 */
function bloqueioCotacao(s, { semCadastro = false } = {}) {
	if (!s) return 'não encontrada';
	if (s.situacao !== 'W') return `está ${String(SITUACOES[s.situacao] || s.situacao).toLowerCase()}`;
	if (base.emCotacao(s)) return `já está na cotação ${base.numeroCotacao(s)}`;
	if (!Number(s.servico) && !semCadastro) return 'o serviço não está no cadastro: use "Associar ao cadastro" antes de levar para a cotação';
	return '';
}

/**
 * Junta as solicitações de um mesmo serviço numa linha da cotação (o desktop e valor_cota aceitam um serviço por
 * cotação): soma as quantidades, junta os escopos com a origem e fica com a menor data desejada e o primeiro local.
 * `lista` = [{ codigo, servico, quantidade, unidade, escopo, local_execucao, data_desejada }] (já do mesmo serviço).
 */
function juntarNaCotacao(lista) {
	const itens = (lista || []).filter(Boolean);
	if (!itens.length) return null;
	const datas = itens.map((s) => s.data_desejada).filter(Boolean).sort();
	const unidades = [...new Set(itens.map((s) => s.unidade).filter(Boolean))];
	return {
		servico: Number(itens[0].servico),
		quantidade: Math.round(itens.reduce((t, s) => t + (Number(s.quantidade) || 0), 0) * 100) / 100,
		unidade: unidades.length === 1 ? unidades[0] : '',
		escopo: itens.length === 1 ? texto(itens[0].escopo) : itens.map((s) => `Solicitação ${numeroExibido('S', s.codigo)}: ${texto(s.escopo)}`).join('\n\n'),
		local_execucao: (itens.find((s) => s.local_execucao) || {}).local_execucao || '',
		data_desejada: datas[0] || null,
		solicitacoes: itens.map((s) => Number(s.codigo)),
	};
}

/**
 * Avisos ao solicitante (sino) quando a solicitação de serviço é atendida, rejeitada ou associada ao cadastro: um por
 * solicitante, sem avisar quem fez a ação. `lista` = [{ codigo, solicitante, servico, descricao, motivo }].
 * Devolve [{ usuario, dados }] para notificacao.criar.
 */
function notificacoes(lista, situacao, { usuario = 0, origem = '' } = {}) {
	if (!['A', 'R', 'ASSOCIADA'].includes(situacao)) return [];
	const porSolicitante = new Map();
	for (const s of lista || []) {
		const solicitante = Number(s && s.solicitante) || 0;
		if (!solicitante || solicitante === Number(usuario)) continue;
		if (!porSolicitante.has(solicitante)) porSolicitante.set(solicitante, []);
		porSolicitante.get(solicitante).push(s);
	}
	const verbo = { A: 'atendida', R: 'rejeitada', ASSOCIADA: 'associada ao cadastro de serviços' }[situacao];
	const plural = { A: 'atendidas', R: 'rejeitadas', ASSOCIADA: 'associadas ao cadastro de serviços' }[situacao];
	const sufixo = origem ? ` ${origem}` : '';
	return [...porSolicitante.entries()].map(([solicitante, itens]) => {
		const um = itens.length === 1;
		const nomes = itens.slice(0, 5).map((i) => `${i.servico ? `${i.servico} - ` : ''}${texto(i.descricao)}`).join('; ') + (itens.length > 5 ? ` e mais ${itens.length - 5}` : '');
		const motivos = situacao === 'R' ? [...new Set(itens.map((i) => texto(i.motivo)).filter(Boolean))] : [];
		const numero1 = numeroExibido('S', itens[0].codigo);
		return {
			usuario: solicitante,
			dados: {
				tipo: 'COMPRA',
				titulo: um ? `Solicitação de serviço ${numero1} ${verbo}` : `${itens.length} solicitações de serviço ${plural}`,
				mensagem: `${um ? `Sua solicitação de serviço ${numero1} foi ${verbo}` : `${itens.length} solicitações de serviço suas foram ${plural}`}${sufixo}: ${nomes}.`
					+ (motivos.length ? ` Motivo: ${motivos.join(' / ')}` : ''),
				link: um ? `purchase/purchase_requests/servico/view/${itens[0].codigo}` : 'purchase/purchase_requests',
				registroTabela: 'solic_servico',
				registroId: um ? itens[0].codigo : '',
			},
		};
	});
}

/** Texto do log de auditoria (rótulos iguais aos da tela). */
function paraLog(s) {
	if (!s) return null;
	const nome = (cod, t) => (Number(cod) > 0 ? `${cod}${t ? ` - ${String(t).trim()}` : ''}` : '');
	return {
		empresa: nome(s.filial, s.empresa),
		solicitante: nome(s.solicitante, s.solicitante_nome),
		servico: Number(s.servico) ? nome(s.servico, s.servico_descricao) : '',
		descricao_livre: texto(s.descricao_livre),
		quantidade: s.quantidade !== undefined && s.quantidade !== null ? Number(s.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '',
		unidade: s.unidade || '',
		escopo: texto(s.escopo),
		local_execucao: texto(s.local_execucao),
		setor: nome(s.setor, s.setor_nome),
		centro_custo: nome(s.centro_custo, s.centro_custo_nome),
		data_desejada: dataBr(s.data_desejada),
		observacao: texto(s.observacao),
		situacao: SITUACOES[s.situacao] || s.situacao || '',
		motivo_rejeicao: texto(s.motivo_rejeicao),
		retrabalho: s.retrabalho_texto || '',
		anexos: (s.anexos || []).map((a) => `${a.nome}${a.enviar_fornecedor === 'S' ? ' (vai ao fornecedor)' : ''}`).join('; '),
	};
}

const ROTULOS_LOG = {
	empresa: 'Empresa', solicitante: 'Solicitante', servico: 'Serviço', descricao_livre: 'Descrição (serviço não cadastrado)',
	quantidade: 'Quantidade', unidade: 'Unidade', escopo: 'Escopo', local_execucao: 'Local de execução', setor: 'Setor de execução',
	centro_custo: 'Centro de custo', data_desejada: 'Data desejada', observacao: 'Observação', situacao: 'Situação',
	motivo_rejeicao: 'Motivo da rejeição', retrabalho: 'Retrabalho', anexos: 'Anexos',
};

module.exports = {
	UNIDADES, MIN_ESCOPO, MAX_ESCOPO, LIMITE_ANEXOS, MAX_ANEXO, TIPOS_ANEXO, ROTULOS_LOG,
	lerChave, chave, numeroExibido, separarChaves, normalizarUnidade, validarServico, lerAnexos, bloqueioCotacao, juntarNaCotacao,
	notificacoes, paraLog,
};
