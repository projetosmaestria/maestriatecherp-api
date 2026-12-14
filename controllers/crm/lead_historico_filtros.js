const { catalogoPublico } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const leadFiltros = require('./lead_filtros');
const helper = require('../../utils/helper.util');
const regras = require('./lead_regras');

/*
 * Filtro avançado e colunas da grid de CRM e BI > Histórico de leads (443 - Histórico de Leads;
 * TFRM_ConsultaAuditoriaLeads, u_consultaauditoriaclienteLead.pas do SAX desktop).
 * Apelidos da listagem (controllers/crm/lead_historico.js): n = registro do histórico (crm_lead_auditoria), u = usuário
 * (cad_vend), l = lead (crm_lead), est = estratégia, fa = fase e si = situação do lead (cad_status), ev = evento
 * (crm_eventos) e md = mídia do evento. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos (nenhum campo é restrito
 * por permissão: a visibilidade do lead já vale para a linha inteira).
 */

const PERMISSAO = '443.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; 443 - Histórico de Leads';
const mensagemPermissao = () => `Você não tem permissão para consultar o histórico de leads.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Permitir (${PERMISSAO})</small>`;

/** Sem a 443.01: 403 com o caminho da liberação (devolve true). */
async function semPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return false;
	res.status(403).json({ message: mensagemPermissao() });
	return true;
}

/** Registro automático (1 ou 0): o desktop marca REGISTRO = 'True'; o SAX Web grava o histórico com STATUS 'HISTORICO'. */
const AUTOMATICO = "(COALESCE(n.REGISTRO, 'False') = 'True' OR COALESCE(n.STATUS, '') = 'HISTORICO')";
const TIPO_SQL = `IF(${AUTOMATICO}, 'AUTOMATICO', 'MANUAL')`;
const TIPOS = [{ valor: 'MANUAL', texto: 'Nota (manual)' }, { valor: 'AUTOMATICO', texto: 'Automático' }];

const CAMPOS = () => ({
	mensagem: { rotulo: 'Mensagem', grupo: 'Registro', tipo: 'texto', sql: 'n.mensagem' },
	status: { rotulo: 'Situação / tipo do registro', grupo: 'Registro', tipo: 'texto', sql: 'TRIM(n.STATUS)' },
	tipo: { rotulo: 'Origem do registro (nota ou automático)', grupo: 'Registro', tipo: 'lista', valorTexto: true, sql: TIPO_SQL },
	usuario: { rotulo: 'Usuário', grupo: 'Registro', tipo: 'lista', sql: 'n.LIG_ID_USUARIO' },
	data_registro: { rotulo: 'Data do registro', grupo: 'Registro', tipo: 'data', sql: regras.data('n.DATA_REGISTRO') },
	data_alteracao: { rotulo: 'Data de alteração do registro', grupo: 'Registro', tipo: 'data', sql: regras.data('n.DATA_ALTERACAO') },
	contato_telefonico: { rotulo: 'Contato telefônico efetuado', grupo: 'Registro', tipo: 'sn', sql: "IF(n.CONTATO_TELEFONICO_EFETUADO = 'S', 'S', 'N')" },
	codigo: { rotulo: 'Código do registro', grupo: 'Registro', tipo: 'numero', sql: 'n.ID_AUDITORIA' },
	lead_nome: { rotulo: 'Nome do lead', grupo: 'Lead', tipo: 'texto', sql: 'l.DESCRICAO' },
	lead_codigo: { rotulo: 'Código do lead', grupo: 'Lead', tipo: 'numero', sql: 'l.ID_LEAD' },
	situacao_lead: { rotulo: 'Situação atual do lead', grupo: 'Lead', tipo: 'lista', sql: 'l.status_lead' },
	probabilidade: { rotulo: 'Probabilidade do lead', grupo: 'Lead', tipo: 'lista', valorTexto: true, sql: 'UPPER(TRIM(l.PROBABILIDADE))' },
	convertido: { rotulo: 'Lead convertido em cliente', grupo: 'Lead', tipo: 'sn', sql: `IF(${regras.CONVERTIDO('l')} = 1, 'S', 'N')` },
	vendedor: { rotulo: 'Vendedor do lead', grupo: 'Lead', tipo: 'lista', sql: 'l.lig_id_responsavel' },
	operador: { rotulo: 'Operador do lead', grupo: 'Lead', tipo: 'lista', sql: 'l.lig_id_operador' },
	estrategia: { rotulo: 'Estratégia', grupo: 'Estratégia', tipo: 'lista', sql: 'l.LIG_ID_ESTRATEGIA' },
	fase: { rotulo: 'Fase atual do lead', grupo: 'Estratégia', tipo: 'lista', sql: 'l.LIG_ID_FASE' },
	evento: { rotulo: 'Evento do lead', grupo: 'Origem', tipo: 'lista', sql: 'l.LIG_ID_EVENTO' },
	midia: { rotulo: 'Mídia (do evento)', grupo: 'Origem', tipo: 'lista', sql: 'ev.id_midia' },
	campanha: { rotulo: 'Campanha (do evento)', grupo: 'Origem', tipo: 'lista', sql: 'ev.id_campanha' },
});

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): data_hora (data e hora do registro), tipo_registro
 * (selo Nota/Automático), status_registro (situação ou tipo gravado), lead (nome em destaque com o código), fase (com
 * a cor do Status) e mensagem (resumo de uma linha; a mensagem inteira fica na prévia e na planilha).
 */
const COLUNAS = () => ({
	codigo: { rotulo: 'Cód.', grupo: 'Registro', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
	data_hora: { rotulo: 'Data e hora', grupo: 'Registro', tipo: 'data_hora', padrao: true, dado: 'data', ordem: 'data_hora' },
	usuario: { rotulo: 'Usuário', grupo: 'Registro', tipo: 'texto', padrao: true, dado: 'usuario', ordem: 'usuario' },
	tipo: { rotulo: 'Origem', grupo: 'Registro', tipo: 'tipo_registro', padrao: true, dado: 'automatico', ordem: 'tipo' },
	status: { rotulo: 'Situação / tipo', grupo: 'Registro', tipo: 'status_registro', padrao: true, dado: 'status', ordem: 'status' },
	lead: { rotulo: 'Lead', grupo: 'Lead', tipo: 'lead', fixa: true, padrao: true, dado: 'lead_nome', ordem: 'lead' },
	evento: { rotulo: 'Evento', grupo: 'Origem', tipo: 'texto', padrao: true, dado: 'evento', ordem: 'evento' },
	midia: { rotulo: 'Mídia', grupo: 'Origem', tipo: 'texto', padrao: true, dado: 'midia', ordem: 'midia' },
	estrategia: { rotulo: 'Estratégia', grupo: 'Estratégia', tipo: 'texto', dado: 'estrategia', ordem: 'estrategia' },
	fase: { rotulo: 'Fase do lead', grupo: 'Estratégia', tipo: 'fase', dado: 'fase', ordem: 'fase' },
	contato_telefonico: { rotulo: 'Contato telefônico', grupo: 'Registro', tipo: 'sn', dado: 'contato_telefonico', ordem: 'contato_telefonico' },
	mensagem: { rotulo: 'Mensagem', grupo: 'Registro', tipo: 'mensagem', padrao: true, dado: 'mensagem' },
	data_alteracao: { rotulo: 'Alteração', grupo: 'Registro', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	vendedor: { rotulo: 'Vendedor do lead', grupo: 'Lead', tipo: 'texto', sql: leadFiltros.nomeVend('ven') },
	situacao_lead: { rotulo: 'Situação atual do lead', grupo: 'Lead', tipo: 'texto', sql: 'TRIM(si.DESCRICAO)' },
});

const ATALHOS = [
	{ nome: 'Só notas (manuais)', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['MANUAL'] }] } },
	{ nome: 'Com contato telefônico', definicao: { op: 'E', itens: [{ campo: 'contato_telefonico', operador: 'sim' }] } },
	{ nome: 'Registros dos últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'data_registro', operador: 'ultimos_dias', valor: 7 }] } },
	{ nome: 'Leads ainda não convertidos', definicao: { op: 'E', itens: [{ campo: 'convertido', operador: 'nao' }] } },
];

/** Quem consulta a tela vê todos os campos (nenhum é restrito por permissão ou integração). */
async function permitido() {
	return () => true;
}

/** GET /crm_lead_historico/filtros — campos, operadores e filtros prontos do filtro avançado, e as colunas da grid. */
async function catalogo(req, res) {
	if (await semPermissao(req, res)) return;
	try {
		const l = await leadFiltros.listas(req);
		const so = (lista) => lista.map(({ valor, texto }) => ({ valor, texto }));
		const opcoes = {
			tipo: TIPOS, probabilidade: regras.PROBABILIDADES, situacao_lead: so(l.situacoes), estrategia: so(l.estrategias), fase: l.fases,
			evento: so(l.eventos), midia: l.midias, campanha: l.campanhas,
			usuario: so(l.colaboradores), vendedor: so(l.colaboradores), operador: so(l.colaboradores),
		};
		const campos = catalogoPublico(CAMPOS(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos, atalhos: ATALHOS, colunas: colunasGrid.catalogoPublico(COLUNAS()) });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do histórico de leads:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos: CAMPOS, colunas: COLUNAS, permitido, catalogo, ATALHOS, TIPOS, TIPO_SQL, AUTOMATICO, PERMISSAO, mensagemPermissao, semPermissao,
};
