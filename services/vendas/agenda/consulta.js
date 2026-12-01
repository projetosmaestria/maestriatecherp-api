const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const { RELATIVOS } = require('./tabelas');

/*
 * Leitura da Agenda: opções (colaboradores e departamentos, como o PreencheColaborador/PreencheDepartamento do
 * desktop), compromissos do período para o calendário, o compromisso com os envolvidos e as buscas de lead e do
 * "relativo a" (campanha, oportunidade, produto).
 */

const ID_PRINCIPAL = 'ID_AGENDA';
const LIMITE_BUSCA = 30;
/** LIMIT/OFFSET da busca (o modal de busca pagina de 20 em 20). */
const pagina = (q) => `LIMIT ${Math.min(Math.max(Number(q.limit) || 20, 1), LIMITE_BUSCA)} OFFSET ${Math.max(Number(q.offset) || 0, 0)}`;
/** Nome do banco sem as crases (para comparar com o information_schema). */
const semCrase = (nome) => String(nome).replace(/`/g, '');

/** Tabelas e colunas opcionais do banco do cliente (nem todo banco tem o CRM completo), guardadas por empresa. */
const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = cacheEstrutura();
	if (cache.valor) return cache.valor;
	const tabs = await b.consultar(`SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri
		AND TABLE_NAME IN ('crm_lead', 'crm_campanhas', 'crm_oportunidade', 'departamento')`, { pri: semCrase(b.PRI()) });
	const [dep] = await b.consultar(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pub AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'DEPARTAMENTO_ID'`, { pub: semCrase(b.PUB()) });
	cache.valor = { tabelas: new Set(tabs.map((x) => x.t.toLowerCase())), departamentoNoColaborador: Number(dep.n) > 0 };
	return cache.valor;
}

/** Colaboradores ativos e não bloqueados, pelo apelido (a lista do desktop). */
function colaboradores() {
	return b.consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), NOME) nome FROM ${b.PUB()}.cad_vend
		WHERE ATIVO = 'S' AND BLOQUEADO = 'N' ORDER BY nome`);
}

/** Departamentos ativos (departamento.ATIVO = -1, como no desktop). */
async function departamentos() {
	const e = await estrutura();
	if (!e.tabelas.has('departamento') || !e.departamentoNoColaborador) return [];
	return b.consultar(`SELECT ID codigo, DESCRICAO nome FROM ${b.PRI()}.departamento WHERE ATIVO = -1 ORDER BY DESCRICAO`);
}

/** Colaboradores ativos dos departamentos (DepartamentoClickCheck do desktop). */
async function colaboradoresDosDepartamentos(ids) {
	const e = await estrutura();
	if (!ids.length || !e.departamentoNoColaborador) return [];
	const r = await b.consultar(`SELECT CODIGO c FROM ${b.PUB()}.cad_vend WHERE ATIVO = 'S' AND DEPARTAMENTO_ID IN (:ids)`, { ids });
	return r.map((x) => Number(x.c));
}

async function nomeColaborador(codigo, tr = null) {
	const [r] = await b.consultar(`SELECT CODIGO codigo, NOME nome, COALESCE(NULLIF(TRIM(APELIDO), ''), NOME) apelido, ATIVO ativo FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: Number(codigo) || 0 }, tr);
	return r || null;
}

/** Opções da tela: o próprio colaborador, a lista de colaboradores/departamentos (só com a 578.05) e o que pode. */
async function opcoes(usuario) {
	const proprio = await nomeColaborador(usuario.codigo);
	const e = await estrutura();
	return {
		proprio: proprio ? { codigo: Number(proprio.codigo), nome: proprio.apelido } : { codigo: usuario.codigo, nome: '' },
		colaboradores: usuario.pode.outros ? await colaboradores() : (proprio ? [{ codigo: Number(proprio.codigo), nome: proprio.apelido }] : []),
		departamentos: usuario.pode.outros ? await departamentos() : [],
		relativos: Object.entries(RELATIVOS).map(([valor, nome]) => ({ valor, nome })),
		tem_leads: e.tabelas.has('crm_lead'),
	};
}

/**
 * Compromissos do período para o calendário. Cada colaborador tem a sua linha (o pai e um filho por envolvido), como
 * no desktop, que mostra o compromisso na coluna de cada um.
 */
async function listar(q, usuario) {
	const per = regras.periodo(q);
	let pedidos = regras.codigos(q.colaboradores);
	const deps = regras.codigos(q.departamentos);
	if (usuario.pode.outros && deps.length) pedidos = [...new Set([...pedidos, ...(await colaboradoresDosDepartamentos(deps))])];
	const lista = regras.colaboradoresVisiveis(pedidos, usuario.codigo, usuario.pode.outros);
	if (!lista.length) return { data: [], colaboradores: [] };
	const e = await estrutura();
	const lead = e.tabelas.has('crm_lead');
	const linhas = await b.consultar(`SELECT a.ID_AGENDA id, a.lig_id_agenda, a.LIG_ID_COLABORADOR colaborador,
			COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME) colaborador_nome, a.ASSUNTO assunto, a.LOCAL local,
			DATE_FORMAT(a.inicio_compromisso, '%Y-%m-%dT%H:%i:%s') inicio,
			DATE_FORMAT(GREATEST(a.fim_compromisso, a.inicio_compromisso), '%Y-%m-%dT%H:%i:%s') fim,
			a.cor_label cor, a.options opcoes, a.LIG_ID_LEAD lead ${lead ? ', l.DESCRICAO lead_nome' : ", '' lead_nome"}
		FROM ${b.PRI()}.agenda a
		LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = a.LIG_ID_COLABORADOR
		${lead ? `LEFT JOIN ${b.PRI()}.crm_lead l ON l.ID_LEAD = a.LIG_ID_LEAD` : ''}
		-- término antes do início (gravado assim pelo desktop): vale o início, para o compromisso aparecer
		WHERE a.LIG_ID_COLABORADOR IN (:lista) AND a.inicio_compromisso < :fim AND GREATEST(a.fim_compromisso, a.inicio_compromisso) >= :inicio
		ORDER BY a.inicio_compromisso, a.ID_AGENDA LIMIT 5000`, { lista, inicio: per.inicio, fim: per.fim });
	const nomes = await b.consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), NOME) nome FROM ${b.PUB()}.cad_vend WHERE CODIGO IN (:lista) ORDER BY nome`, { lista });
	return {
		data: linhas.map((l) => {
			const cor = regras.corParaHex(l.cor);
			return {
				id: Number(l.id), grupo: regras.idDoGrupo(l), colaborador: Number(l.colaborador), colaborador_nome: l.colaborador_nome || '',
				assunto: l.assunto || '', local: l.local || '', inicio: l.inicio, fim: l.fim, cor, cor_texto: regras.corDoTexto(cor),
				lembrete: (Number(l.opcoes) & regras.OPCAO_LEMBRETE) === regras.OPCAO_LEMBRETE,
				lead: Number(l.lead) || 0, lead_nome: l.lead_nome || '',
			};
		}),
		colaboradores: nomes.map((x) => ({ codigo: Number(x.codigo), nome: x.nome })),
	};
}

/** Linhas do grupo (o pai e os envolvidos), na transação quando houver. */
async function linhasDoGrupo(grupo, tr = null, travar = false) {
	return b.consultar(`SELECT a.ID_AGENDA id, a.lig_id_agenda, a.LIG_ID_COLABORADOR colaborador FROM ${b.PRI()}.agenda a
		WHERE a.ID_AGENDA = :g OR a.lig_id_agenda = :g ORDER BY a.ID_AGENDA ${travar ? 'FOR UPDATE' : ''}`, { g: grupo }, tr);
}

/** Nome do "relativo a" (campanha, oportunidade ou produto). */
async function nomeRelativo(tipo, id, tr = null) {
	if (!tipo || !id) return '';
	const e = await estrutura();
	let r = [];
	if (tipo === 'CAMPANHA' && e.tabelas.has('crm_campanhas')) r = await b.consultar(`SELECT descricao n FROM ${b.PRI()}.crm_campanhas WHERE id = :id`, { id }, tr);
	if (tipo === 'OPORTUNIDADE' && e.tabelas.has('crm_oportunidade')) {
		r = await b.consultar(`SELECT CONCAT(o.DESCRICAO, IF(c.NOME IS NULL, '', CONCAT(' - ', c.NOME))) n FROM ${b.PRI()}.crm_oportunidade o
			LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = o.lig_id_pessoa WHERE o.ID_OPORTUNIDADE = :id`, { id }, tr);
	}
	if (tipo === 'PRODUTO') r = await b.consultar(`SELECT DESCRICAO n FROM ${b.PUB()}.cad_prod WHERE CODIGO = :id`, { id }, tr);
	return r[0] ? String(r[0].n || '') : '';
}

async function nomeLead(id, tr = null) {
	const e = await estrutura();
	if (!id || !e.tabelas.has('crm_lead')) return '';
	const [r] = await b.consultar(`SELECT DESCRICAO n FROM ${b.PRI()}.crm_lead WHERE ID_LEAD = :id`, { id }, tr);
	return r ? String(r.n || '') : '';
}

/**
 * O compromisso (pelo código de qualquer linha do grupo): os dados do pai e os envolvidos. Sem a 578.05, só abre o
 * compromisso de que o usuário participa.
 */
async function detalhe(id, usuario, tr = null) {
	const [linha] = await b.consultar(`SELECT ID_AGENDA id, lig_id_agenda FROM ${b.PRI()}.agenda WHERE ID_AGENDA = :id`, { id: Number(id) || 0 }, tr);
	if (!linha) throw new ErroBaixa(404, 'Compromisso não encontrado. Ele pode ter sido excluído; atualize a agenda.');
	const grupo = regras.idDoGrupo(linha);
	const [pai] = await b.consultar(`SELECT a.ID_AGENDA id, a.LIG_ID_COLABORADOR responsavel, a.ASSUNTO assunto, a.LOCAL local, a.DESCRICAO descricao,
			DATE_FORMAT(a.inicio_compromisso, '%Y-%m-%dT%H:%i') inicio, DATE_FORMAT(a.fim_compromisso, '%Y-%m-%dT%H:%i') fim,
			a.cor_label cor, a.options opcoes, TIME_FORMAT(a.tempo_antes_lembrete, '%H:%i:%s') tempo_lembrete, a.lembrete_colaborador texto_lembrete,
			a.LIG_ID_LEAD lead, a.RELATIVO relativo, a.LIG_ID_RELATIVO relativo_id,
			DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d') cadastro, DATE_FORMAT(a.DATA_ALTERACAO, '%Y-%m-%d') alteracao
		FROM ${b.PRI()}.agenda a WHERE a.ID_AGENDA = :g`, { g: grupo }, tr);
	if (!pai) throw new ErroBaixa(404, 'Compromisso não encontrado. Ele pode ter sido excluído; atualize a agenda.');
	const envolvidos = await b.consultar(`SELECT a.ID_AGENDA id, a.LIG_ID_COLABORADOR codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME) nome
		FROM ${b.PRI()}.agenda a LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = a.LIG_ID_COLABORADOR
		WHERE a.lig_id_agenda = :g AND a.ID_AGENDA <> :g ORDER BY nome`, { g: grupo }, tr);
	const resp = await nomeColaborador(pai.responsavel, tr);
	const relativo = RELATIVOS[String(pai.relativo || '').toUpperCase()] ? String(pai.relativo).toUpperCase() : '';
	const r = {
		id: Number(pai.id), responsavel: Number(pai.responsavel), responsavel_nome: resp ? resp.apelido : '',
		assunto: pai.assunto || '', local: pai.local || '', descricao: pai.descricao || '', inicio: pai.inicio, fim: pai.fim,
		cor: regras.corParaHex(pai.cor), lembrete: (Number(pai.opcoes) & regras.OPCAO_LEMBRETE) === regras.OPCAO_LEMBRETE,
		minutos_lembrete: regras.minutosDoTempo(pai.tempo_lembrete), texto_lembrete: pai.texto_lembrete || '',
		lead: Number(pai.lead) || 0, lead_nome: await nomeLead(Number(pai.lead) || 0, tr),
		relativo, relativo_id: relativo ? Number(pai.relativo_id) || 0 : 0,
		relativo_nome: relativo ? await nomeRelativo(relativo, Number(pai.relativo_id) || 0, tr) : '',
		cadastro: pai.cadastro, alteracao: pai.alteracao,
		envolvidos: envolvidos.map((e) => ({ id: Number(e.id), codigo: Number(e.codigo), nome: e.nome || '' })),
	};
	if (!usuario.pode.outros && !regras.participa(r, usuario.codigo)) {
		throw new ErroBaixa(403, 'Este compromisso é da agenda de outro colaborador. Para abri-lo, peça a permissão Ver Agenda de outros colaboradores (578.05).');
	}
	return r;
}

/** Busca de lead (o FR_SelecionaLead do desktop): código ou parte da descrição. */
async function buscarLeads(q) {
	const e = await estrutura();
	if (!e.tabelas.has('crm_lead')) return [];
	const t = String(q.texto || '').trim();
	const num = /^\d+$/.test(t) ? Number(t) : 0;
	return b.consultar(`SELECT ID_LEAD codigo, DESCRICAO nome FROM ${b.PRI()}.crm_lead
		WHERE ${num ? 'ID_LEAD = :num OR ' : ''}DESCRICAO LIKE :t ORDER BY DESCRICAO ${pagina(q)}`, { num, t: `%${t}%` });
}

/** Busca do "relativo a": campanhas ativas, oportunidades em andamento ou produtos ativos (as pesquisas do desktop). */
async function buscarRelativos(q) {
	const tipo = String(q.tipo || '').toUpperCase();
	if (!RELATIVOS[tipo]) throw new ErroBaixa(422, 'Escolha campanha, oportunidade ou produto.');
	const e = await estrutura();
	const t = String(q.texto || '').trim();
	const num = /^\d+$/.test(t) ? Number(t) : 0;
	const p = { num, t: `%${t}%` };
	if (tipo === 'CAMPANHA') {
		if (!e.tabelas.has('crm_campanhas')) return [];
		return b.consultar(`SELECT id codigo, descricao nome FROM ${b.PRI()}.crm_campanhas WHERE ativo = 1 AND (${num ? 'id = :num OR ' : ''}descricao LIKE :t)
			ORDER BY descricao ${pagina(q)}`, p);
	}
	if (tipo === 'OPORTUNIDADE') {
		if (!e.tabelas.has('crm_oportunidade')) return [];
		return b.consultar(`SELECT o.ID_OPORTUNIDADE codigo, CONCAT(o.DESCRICAO, IF(c.NOME IS NULL, '', CONCAT(' - ', c.NOME))) nome
			FROM ${b.PRI()}.crm_oportunidade o LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = o.lig_id_pessoa
			WHERE o.DATA_TERMINO > CURRENT_DATE AND (${num ? 'o.ID_OPORTUNIDADE = :num OR ' : ''}o.DESCRICAO LIKE :t OR c.NOME LIKE :t)
			ORDER BY o.DESCRICAO ${pagina(q)}`, p);
	}
	return b.consultar(`SELECT CODIGO codigo, DESCRICAO nome FROM ${b.PUB()}.cad_prod WHERE ATIVO = 'S' AND (${num ? 'CODIGO = :num OR ' : ''}DESCRICAO LIKE :t)
		ORDER BY DESCRICAO ${pagina(q)}`, p);
}

module.exports = {
	ID_PRINCIPAL, estrutura, opcoes, listar, detalhe, linhasDoGrupo, nomeColaborador, nomeLead, nomeRelativo, buscarLeads, buscarRelativos,
	colaboradoresDosDepartamentos,
};
