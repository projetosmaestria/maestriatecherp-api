const bancoEmpresa = require('../../../utils/banco_empresa');
const { PRODUCAO, PUBLICO, comNome, simNao, opcoesDe, caseDe, calendarios, horarioInativoNovo, contar, qtd, ativoSql, filtroAtivo, tem } = require('./util');

/*
 * PPCP > Cadastros > Células de trabalho (celulas_trab). Regras do desktop (CadCelulaTrab.pas / CelulasTrab.pas):
 * nome obrigatório e sem repetir, horário de trabalho ("calendário" no desktop) obrigatório, tempo da célula em HH:MM (minutos até 59), tipo interna ou
 * externa, tempo contínuo ou em horas úteis e o dispositivo conectado (IP com porta ou serial).
 * Em uso (não exclui): etapas de roteiro (itemoperacao com CEL_TER = 'C'), operações das ordens de produção,
 * máquinas e colaboradores ligados à célula.
 * Setor de estoque (ESTOQUE_ID, opcional): setor onde a célula produz — o Painel de operações o sugere para a entrada da produção e
 * as rotinas que produzem pela célula (ex.: produção automática na venda) baixam e dão entrada nele. Sem setor (NULL) = o setor padrão
 * de cada rotina. O desktop não usa a coluna.
 */

const TIPOS = { I: 'Interna', E: 'Externa (terceirizada)' };
const TIPOS_TEMPO = { CONTINUO: 'Contínuo', UTIL: 'Horas úteis' };
const DISPOSITIVOS = { IP: 'Rede (IP)', SERIAL: 'Serial' };
const IMPRESSORAS = { LOCAL: 'Local', IP: 'Rede (IP)', API: 'API (serviço de impressão)' };
// Linguagem de comando da etiqueta (padrão da célula): a API monta ZPL, ESC/POS ou PPLA conforme a impressora
const LINGUAGENS_IMPRESSORA = { ZPL: 'Zebra (ZPL)', ESCPOS: 'Epson (ESC/POS)', PPLA: 'Argox (PPLA)' };
// Tipo API: IMPRESSORA_ENDERECO guarda o NOME DO SERVIÇO de impressão (fila lida pelo agente-impressao)
const SERVICO_IMPRESSAO = /^[A-Za-z0-9._-]{1,50}$/;
// As colunas de impressora só existem depois do script do SAX; antes dele o cadastro segue sem esse grupo
const temImpressora = () => tem('celulas_trab', 'IMPRESSORA_TIPO') && tem('celulas_trab', 'IMPRESSORA_ENDERECO');
// IMPRESSORA_LINGUAGEM: script_celula_impressora_linguagem.sql (scripts_banco)
const temLinguagem = () => temImpressora() && tem('celulas_trab', 'IMPRESSORA_LINGUAGEM');

// DEPARTAMENTO_ID: script_celula_departamento.sql (scripts_banco). Departamento do SAX (departamento.ID): agrupa as células por departamento
// e permite que o usuário de um departamento veja só as células dele. Antes do script o cadastro segue sem o campo.
const temDepartamento = () => tem('celulas_trab', 'DEPARTAMENTO_ID');
const PRINCIPAL = () => bancoEmpresa.banco('principal');
const departamentos = ({ consultar }) => consultar(`SELECT ID valor, TRIM(DESCRICAO) texto FROM ${PRINCIPAL()}.departamento WHERE ATIVO <> 0 ORDER BY DESCRICAO`).catch(() => []);
// ESTOQUE_ID: setor de estoque da célula (setores do principal). Lista os setores ativos e os inativos que alguma célula ainda usa.
const temSetorEstoque = () => tem('celulas_trab', 'ESTOQUE_ID');
const setoresEstoque = ({ consultar }) => consultar(`SELECT s.CODIGO valor, CONCAT(TRIM(s.NOME), IF(s.ATIVO = 'N', ' (inativo)', '')) texto FROM ${PRINCIPAL()}.setores s
	WHERE s.ATIVO <> 'N' OR s.CODIGO IN (SELECT ESTOQUE_ID FROM ${PRODUCAO}.celulas_trab WHERE ESTOQUE_ID > 0) ORDER BY s.NOME`).catch(() => []);

const QTD_MAQUINAS = () => qtd(`${PRODUCAO}.maquinas m`, 'm.CELULA_TRAB = c.CODIGO');
const QTD_ETAPAS = () => qtd(`${PRODUCAO}.itemoperacao i`, "i.CEL_TER = 'C' AND i.COD_CELULA_TER = c.CODIGO");
const MINUTOS = 'ROUND(TIME_TO_SEC(c.TEMPO_CELULA) / 60)';

module.exports = {
	chave: 'celulas',
	tela: 'ppcp_celulas',
	item: '431',
	tabela: 'celulas_trab',
	alias: 'c',
	// IMPRESSORA_*: script CELULA_TRABALHO_IMPRESSORA do SAX (PCP/script_atualizacao_bd); sem ele a célula funciona sem o grupo Impressora
	colunasOpcionais: [['celulas_trab', 'ATIVO'], ['celulas_trab', 'IMPRESSORA_TIPO'], ['celulas_trab', 'IMPRESSORA_ENDERECO'], ['celulas_trab', 'IMPRESSORA_LINGUAGEM'], ['celulas_trab', 'DEPARTAMENTO_ID'], ['celulas_trab', 'ESTOQUE_ID'], ['horario', 'ATIVO']],
	nome: { singular: 'célula de trabalho', plural: 'células de trabalho', artigo: 'a' },
	semUso: 'desmarque-a e exclua as demais, ou inative o cadastro (a célula inativa continua nas etapas e ordens que já a usam, mas não é oferecida em novos vínculos)',

	select: () => `c.CODIGO codigo, c.NOME nome, c.TIPO tipo, ${caseDe('c.TIPO', TIPOS)} tipo_texto,
		c.CALENDARIO calendario, TRIM(h.Descricao) nome_calendario, TIME_FORMAT(c.TEMPO_CELULA, '%H:%i') tempo_celula,
		c.TIPO_TEMPO tipo_tempo, ${caseDe('c.TIPO_TEMPO', TIPOS_TEMPO)} tipo_tempo_texto, IF(c.INFORMAR_PERDA = 'N', 'N', 'S') informar_perda,
		c.DISPOSITIVO dispositivo, c.DISPOSITIVO_TIPO dispositivo_tipo, c.DISPOSITIVO_ENDERECO dispositivo_endereco,
		c.DISPOSITIVO_PORTA dispositivo_porta, ${temImpressora() ? "IF(c.IMPRESSORA_TIPO IN ('IP', 'API'), c.IMPRESSORA_TIPO, 'LOCAL') impressora_tipo, c.IMPRESSORA_ENDERECO impressora_endereco," : "'LOCAL' impressora_tipo, NULL impressora_endereco,"}
		${temLinguagem() ? "IF(c.IMPRESSORA_LINGUAGEM IN ('ESCPOS', 'PPLA'), c.IMPRESSORA_LINGUAGEM, 'ZPL')" : "'ZPL'"} impressora_linguagem,
		${temDepartamento() ? 'COALESCE(c.DEPARTAMENTO_ID, 0) departamento, TRIM(dep.DESCRICAO) nome_departamento,' : '0 departamento, NULL nome_departamento,'}
		${temSetorEstoque() ? 'COALESCE(c.ESTOQUE_ID, 0) setor_estoque, TRIM(se.NOME) nome_setor_estoque,' : '0 setor_estoque, NULL nome_setor_estoque,'}
		${QTD_MAQUINAS()} qtd_maquinas, ${QTD_ETAPAS()} qtd_etapas, ${ativoSql('c', 'celulas_trab')} ativo`,
	joins: () => `LEFT JOIN ${PRODUCAO}.horario h ON h.CODIGO = c.CALENDARIO${temDepartamento() ? ` LEFT JOIN ${PRINCIPAL()}.departamento dep ON dep.ID = c.DEPARTAMENTO_ID` : ''}${temSetorEstoque() ? ` LEFT JOIN ${PRINCIPAL()}.setores se ON se.CODIGO = c.ESTOQUE_ID` : ''}`,
	busca: { textos: ['c.NOME'], codigos: ['c.CODIGO'] },
	filtros: {
		ativo: filtroAtivo('c', 'celulas_trab'),
		tipo: (v) => (TIPOS[v] ? ['c.TIPO = :tipo', { tipo: v }] : null),
		calendario: (v) => (/^\d+$/.test(v) ? ['c.CALENDARIO = :calendario', { calendario: Number(v) }] : null),
		departamento: (v) => (temDepartamento() && /^\d+$/.test(v) ? ['c.DEPARTAMENTO_ID = :departamento', { departamento: Number(v) }] : null),
		setor_estoque: (v) => (temSetorEstoque() && /^\d+$/.test(v) ? ['c.ESTOQUE_ID = :setor_estoque', { setor_estoque: Number(v) }] : null),
	},
	ordenacoes: {
		ativo: 'ativo', nome_departamento: 'dep.DESCRICAO', nome_setor_estoque: 'se.NOME',
		codigo: 'c.CODIGO', nome: 'c.NOME', tipo: 'c.TIPO', nome_calendario: 'h.Descricao', tempo_celula: 'c.TEMPO_CELULA',
		qtd_maquinas: 'qtd_maquinas', qtd_etapas: 'qtd_etapas',
	},
	ordemPadrao: 'nome',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		get ativo() { return { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativoSql('c', 'celulas_trab') }; },
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'c.NOME' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.TIPO' },
		calendario: { rotulo: 'Horário de trabalho', grupo: 'Tempo', tipo: 'lista', sql: 'c.CALENDARIO', semValor: '(COALESCE(c.CALENDARIO, 0) = 0)' },
		tempo_minutos: { rotulo: 'Tempo da célula (minutos)', grupo: 'Tempo', tipo: 'numero', sql: MINUTOS },
		tipo_tempo: { rotulo: 'Contagem do tempo', grupo: 'Tempo', tipo: 'lista', valorTexto: true, sql: 'c.TIPO_TEMPO' },
		informar_perda: { rotulo: 'Informa perda no apontamento', grupo: 'Apontamento', tipo: 'sn', sql: "IF(c.INFORMAR_PERDA = 'N', 'N', 'S')" },
		dispositivo: { rotulo: 'Dispositivo conectado', grupo: 'Dispositivo', tipo: 'sn', sql: "IF(c.DISPOSITIVO = 'S', 'S', 'N')" },
		dispositivo_tipo: { rotulo: 'Tipo de conexão', grupo: 'Dispositivo', tipo: 'lista', valorTexto: true, sql: 'c.DISPOSITIVO_TIPO' },
		dispositivo_endereco: { rotulo: 'Endereço do dispositivo', grupo: 'Dispositivo', tipo: 'texto', sql: 'c.DISPOSITIVO_ENDERECO' },
		...(temDepartamento() ? { departamento: { rotulo: 'Departamento', grupo: 'Identificação', tipo: 'lista', sql: 'c.DEPARTAMENTO_ID', semValor: '(COALESCE(c.DEPARTAMENTO_ID, 0) = 0)' } } : {}),
		...(temSetorEstoque() ? { setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Estoque', tipo: 'lista', sql: 'c.ESTOQUE_ID', semValor: '(COALESCE(c.ESTOQUE_ID, 0) = 0)' } } : {}),
		...(temImpressora() ? {
			impressora_tipo: { rotulo: 'Tipo da impressora', grupo: 'Impressora', tipo: 'lista', valorTexto: true, sql: "IF(c.IMPRESSORA_TIPO IN ('IP', 'API'), c.IMPRESSORA_TIPO, 'LOCAL')" },
			impressora_endereco: { rotulo: 'Endereço da impressora', grupo: 'Impressora', tipo: 'texto', sql: 'c.IMPRESSORA_ENDERECO' },
		} : {}),
		get qtd_maquinas() { return { rotulo: 'Quantidade de máquinas', grupo: 'Uso', tipo: 'numero', sql: QTD_MAQUINAS() }; },
		get qtd_etapas() { return { rotulo: 'Etapas de roteiro que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_ETAPAS() }; },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Célula', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'tipo_texto', ordem: 'tipo' },
		...(temDepartamento() ? { departamento: { rotulo: 'Departamento', grupo: 'Identificação', tipo: 'texto', dado: 'nome_departamento', ordem: 'nome_departamento' } } : {}),
		...(temSetorEstoque() ? { setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Estoque', tipo: 'texto', dado: 'nome_setor_estoque', ordem: 'nome_setor_estoque' } } : {}),
		calendario: { rotulo: 'Horário de trabalho', grupo: 'Tempo', tipo: 'texto', dado: 'nome_calendario', ordem: 'nome_calendario' },
		tempo_celula: { rotulo: 'Tempo (HH:MM)', grupo: 'Tempo', tipo: 'texto', padrao: true, dado: 'tempo_celula', ordem: 'tempo_celula' },
		tipo_tempo: { rotulo: 'Contagem do tempo', grupo: 'Tempo', tipo: 'texto', dado: 'tipo_tempo_texto', ordem: false },
		informar_perda: { rotulo: 'Informa perda', grupo: 'Apontamento', tipo: 'sn', padrao: true, dado: 'informar_perda', ordem: false },
		dispositivo: { rotulo: 'Dispositivo', grupo: 'Dispositivo', tipo: 'sn', dado: 'dispositivo', ordem: false },
		dispositivo_endereco: { rotulo: 'Endereço do dispositivo', grupo: 'Dispositivo', tipo: 'texto', sql: "NULLIF(CONCAT_WS(':', NULLIF(TRIM(c.DISPOSITIVO_ENDERECO), ''), IF(c.DISPOSITIVO_TIPO = 'IP', NULLIF(TRIM(c.DISPOSITIVO_PORTA), ''), NULL)), '')" },
		...(temImpressora() ? { impressora_endereco: { rotulo: 'Impressora', grupo: 'Impressora', tipo: 'texto', sql: "NULLIF(TRIM(c.IMPRESSORA_ENDERECO), '')" } } : {}),
		qtd_maquinas: { rotulo: 'Máquinas', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_maquinas', ordem: 'qtd_maquinas' },
		qtd_etapas: { rotulo: 'Etapas de roteiro', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_etapas', ordem: 'qtd_etapas' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Células externas (terceirizadas)', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['E'] }] } },
		{ nome: 'Sem máquinas', definicao: { op: 'E', itens: [{ campo: 'qtd_maquinas', operador: 'igual', valor: 0 }] } },
		{ nome: 'Com dispositivo conectado', definicao: { op: 'E', itens: [{ campo: 'dispositivo', operador: 'sim' }] } },
	],
	opcoes: async (ctx) => ({ calendarios: await calendarios(ctx), departamentos: temDepartamento() ? await departamentos(ctx) : [], setores_estoque: temSetorEstoque() ? await setoresEstoque(ctx) : [] }),
	opcoesFiltro: async (ctx) => ({ tipo: opcoesDe(TIPOS), tipo_tempo: opcoesDe(TIPOS_TEMPO), dispositivo_tipo: opcoesDe(DISPOSITIVOS), impressora_tipo: opcoesDe(IMPRESSORAS), calendario: await calendarios(ctx), departamento: temDepartamento() ? await departamentos(ctx) : [], setor_estoque: temSetorEstoque() ? await setoresEstoque(ctx) : [] }),

	async montar(body, { v, consultar, codigoAtual }) {
		const dados = {
			NOME: v.texto('nome', 'o nome', { max: 100, obrigatorio: true }),
			TIPO: v.opcao('tipo', 'o tipo (interna ou externa)', TIPOS, { padrao: 'I' }),
			CALENDARIO: await v.vinculo('calendario', 'o horário de trabalho', `SELECT CODIGO FROM ${PRODUCAO}.horario WHERE CODIGO = :codigo`, { obrigatorio: true }),
			TIPO_TEMPO: v.opcao('tipo_tempo', 'a contagem do tempo', TIPOS_TEMPO, { padrao: 'CONTINUO' }),
			INFORMAR_PERDA: v.sn('informar_perda', 'S'),
			DISPOSITIVO: v.sn('dispositivo', 'N'),
			DISPOSITIVO_TIPO: v.opcao('dispositivo_tipo', 'o tipo de conexão do dispositivo', DISPOSITIVOS, { obrigatorio: false, padrao: 'IP' }),
			DISPOSITIVO_ENDERECO: v.texto('dispositivo_endereco', 'o endereço do dispositivo', { max: 50 }),
			DISPOSITIVO_PORTA: v.texto('dispositivo_porta', 'a porta do dispositivo', { max: 5 }),
		};
		// Horário inativo: só continua na célula que já o usa
		if (await horarioInativoNovo(consultar, 'celulas_trab', codigoAtual, dados.CALENDARIO)) v.problema('O horário de trabalho escolhido está inativo: escolha um horário ativo');
		if (temDepartamento()) dados.DEPARTAMENTO_ID = await v.vinculo('departamento', 'o departamento', `SELECT ID FROM ${PRINCIPAL()}.departamento WHERE ID = :codigo`);
		// Setor de estoque da célula: vazio grava NULL (sem setor próprio)
		if (temSetorEstoque()) dados.ESTOQUE_ID = (await v.vinculo('setor_estoque', 'o setor de estoque', `SELECT CODIGO FROM ${PRINCIPAL()}.setores WHERE CODIGO = :codigo`)) || null;
		// Tempo da célula: HH:MM (como o desktop, minutos até 59; vazio = 00:00)
		const tempo = String(body.tempo_celula || '').trim();
		if (!tempo) dados.TEMPO_CELULA = '00:00:00';
		else if (/^\d{1,3}:[0-5]\d$/.test(tempo) && Number(tempo.split(':')[0]) <= 838) dados.TEMPO_CELULA = `${tempo.padStart(5, '0')}:00`;
		else v.problema('Informe o tempo da célula no formato HH:MM (minutos de 00 a 59)');
		// Impressora de etiquetas da célula (CadCelulaTrab.pas: LOCAL ou IP + endereço de até 100 caracteres)
		if (temImpressora()) {
			dados.IMPRESSORA_TIPO = v.opcao('impressora_tipo', 'o tipo da impressora (local, rede ou API)', IMPRESSORAS, { obrigatorio: false, padrao: 'LOCAL' });
			dados.IMPRESSORA_ENDERECO = v.texto('impressora_endereco', dados.IMPRESSORA_TIPO === 'API' ? 'o nome do serviço de impressão' : 'o endereço da impressora', { max: 100 });
			if (dados.IMPRESSORA_TIPO === 'API') {
				if (!dados.IMPRESSORA_ENDERECO) v.problema('Informe o nome do serviço de impressão');
				else if (!SERVICO_IMPRESSAO.test(dados.IMPRESSORA_ENDERECO)) v.problema('O nome do serviço de impressão aceita só letras, números, ponto, sublinhado e hífen (até 50 caracteres)');
			}
			if (temLinguagem()) dados.IMPRESSORA_LINGUAGEM = v.opcao('impressora_linguagem', 'a linguagem da impressora (ZPL, ESC/POS ou PPLA)', LINGUAGENS_IMPRESSORA, { obrigatorio: false, padrao: 'ZPL' });
		}
		if (dados.DISPOSITIVO === 'S' && !dados.DISPOSITIVO_ENDERECO) v.problema('Informe o endereço do dispositivo conectado');
		if (dados.DISPOSITIVO_TIPO === 'IP' && dados.DISPOSITIVO_PORTA && !/^\d{1,5}$/.test(dados.DISPOSITIVO_PORTA)) v.problema('A porta do dispositivo deve ter só números');
		if (dados.DISPOSITIVO_TIPO === 'SERIAL') dados.DISPOSITIVO_PORTA = '';
		return { dados };
	},
	unico: { coluna: 'NOME', mensagem: 'Já existe uma célula de trabalho com este nome' },

	usos: () => [
		{ nome: 'etapa(s) de roteiro', sql: contar(`${PRODUCAO}.itemoperacao`, "CEL_TER = 'C' AND COD_CELULA_TER = :codigo") },
		{ nome: 'operação(ões) de ordem de produção', sql: contar(`${PRODUCAO}.operacao_producao`, 'COD_CELULA_TER = :codigo') },
		{ nome: 'máquina(s)', sql: contar(`${PRODUCAO}.maquinas`, 'CELULA_TRAB = :codigo') },
		{ nome: 'colaborador(es)', sql: contar(`${PUBLICO}.cad_vend`, 'CELULA_TRABALHO = :codigo') },
	],
	rotulos: {
		ativo: 'Situação',
		nome: 'Nome', tipo: 'Tipo', departamento: 'Departamento', setor_estoque: 'Setor de estoque', calendario: 'Horário de trabalho', tempo_celula: 'Tempo da célula', tipo_tempo: 'Contagem do tempo',
		informar_perda: 'Informa perda no apontamento', dispositivo: 'Dispositivo conectado', dispositivo_tipo: 'Tipo de conexão',
		dispositivo_endereco: 'Endereço do dispositivo', dispositivo_porta: 'Porta do dispositivo',
		impressora_tipo: 'Tipo da impressora', impressora_endereco: 'Endereço da impressora / serviço', impressora_linguagem: 'Linguagem da impressora',
	},
	ignorarNoLog: ['qtd_maquinas', 'qtd_etapas'],
	paraLog: (r) => ({
		ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo',
		nome: r.nome, tipo: TIPOS[r.tipo] || r.tipo, departamento: comNome(r.departamento, r.nome_departamento), setor_estoque: comNome(r.setor_estoque, r.nome_setor_estoque), calendario: comNome(r.calendario, r.nome_calendario), tempo_celula: r.tempo_celula,
		tipo_tempo: TIPOS_TEMPO[r.tipo_tempo] || r.tipo_tempo, informar_perda: simNao(r.informar_perda), dispositivo: simNao(r.dispositivo),
		dispositivo_tipo: r.dispositivo === 'S' ? DISPOSITIVOS[r.dispositivo_tipo] || r.dispositivo_tipo : '',
		dispositivo_endereco: r.dispositivo_endereco, dispositivo_porta: r.dispositivo_porta,
		impressora_tipo: IMPRESSORAS[r.impressora_tipo] || r.impressora_tipo, impressora_endereco: r.impressora_endereco,
		impressora_linguagem: LINGUAGENS_IMPRESSORA[r.impressora_linguagem] || r.impressora_linguagem,
	}),
	descricao: (r) => r.nome,
};
