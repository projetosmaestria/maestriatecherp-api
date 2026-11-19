const { PRODUCAO, contar, qtd, ativoSql, filtroAtivo } = require('./util');
const ht = require('../../../services/ppcp/horario_trabalho');

/*
 * PPCP > Cadastros > Horários de trabalho (horario + horariodomingo ... horariosabado). Desktop: PCP/HorarioTrabalho.pas
 * e PCP/Cad_HorarioTrabalho.pas (form TForm_Horario), menu PPCP > Cadastros > "Horário de trabalho", sem permissão.
 * Cada dia tem até 3 turnos (entrada/saída e intervalo) numa tabela própria ligada por CODIGO<dia>; 00:00 = sem turno.
 * Regras (services/ppcp/horario_trabalho.js): descrição obrigatória e sem repetir; turno com os dois lados, entrada
 * diferente da saída, intervalo dentro do turno e turnos sem sobreposição; saída menor que a entrada = dia seguinte.
 * A gravação cria/atualiza a linha de cada um dos 7 dias junto com o horário; a exclusão apaga os dias junto.
 * Em uso (não exclui): células de trabalho e recursos (CALENDARIO). Inativo não é oferecido nas células/recursos.
 */

const AL = (d) => `h_${d.chave}`;
const TEMPO = (coluna) => `TIME_TO_SEC(COALESCE(${coluna}, '00:00:00'))`;
// Minutos de um turno: saída menos entrada (dia seguinte quando menor) menos o intervalo
const MIN_TURNO = (a, n) => `(MOD(${TEMPO(`${a}.SAIDA${n}`)} - ${TEMPO(`${a}.ENTRADA${n}`)} + 86400, 86400) - MOD(${TEMPO(`${a}.SAIINTERVALO${n}`)} - ${TEMPO(`${a}.ENTINTERVALO${n}`)} + 86400, 86400))`;
const MIN_DIA = (d) => `COALESCE(ROUND((${ht.TURNOS.map((n) => MIN_TURNO(AL(d), n)).join(' + ')}) / 60), 0)`;
const MIN_SEMANA = () => `(${ht.DIAS.map(MIN_DIA).join(' + ')})`;
const DIAS_TRAB = () => `(${ht.DIAS.map((d) => `IF(${MIN_DIA(d)} > 0, 1, 0)`).join(' + ')})`;
const DIAS_TEXTO = () => `CONCAT_WS(', ', ${ht.DIAS.map((d) => `IF(${MIN_DIA(d)} > 0, '${d.curto}', NULL)`).join(', ')})`;
// Entrada/saída de um turno como HH:MM (vazio quando não há turno: 00:00 nos dois lados)
const HORA = (d, n, coluna) => `IF(${TEMPO(`${AL(d)}.ENTRADA${n}`)} = 0 AND ${TEMPO(`${AL(d)}.SAIDA${n}`)} = 0, NULL, TIME_FORMAT(${AL(d)}.${coluna}${n}, '%H:%i'))`;

const QTD_CELULAS = () => qtd(`${PRODUCAO}.celulas_trab c`, 'c.CALENDARIO = h.CODIGO');
const QTD_RECURSOS = () => qtd(`${PRODUCAO}.recursos r`, 'r.CALENDARIO = h.CODIGO');
const ROTULO_TURNO = { 1: '1º turno', 2: '2º turno', 3: '3º turno' };

module.exports = {
	chave: 'horarios',
	tela: 'ppcp_horarios',
	item: '1037',
	tabela: 'horario',
	alias: 'h',
	colunasOpcionais: [['horario', 'ATIVO']],
	nome: { singular: 'horário de trabalho', plural: 'horários de trabalho', artigo: 'o' },
	semUso: 'desmarque-o e exclua os demais, ou inative o cadastro (o horário inativo continua nas células e recursos que já o usam, mas não é oferecido em novos)',

	select: () => `h.CODIGO codigo, h.Descricao descricao, ${MIN_SEMANA()} minutos_semana, ${DIAS_TRAB()} dias_trabalhados,
		${DIAS_TEXTO()} dias_texto, ${ht.DIAS.map((d) => `${MIN_DIA(d)} min_${d.chave}`).join(', ')},
		${QTD_CELULAS()} qtd_celulas, ${QTD_RECURSOS()} qtd_recursos, ${ativoSql('h', 'horario')} ativo`,
	// Uma linha por dia (a de menor código, se o desktop tiver gravado mais de uma)
	joins: () => ht.DIAS.map((d) => `LEFT JOIN ${PRODUCAO}.${d.tabela} ${AL(d)} ON ${AL(d)}.CODIGO = (SELECT MIN(x.CODIGO) FROM ${PRODUCAO}.${d.tabela} x WHERE x.${d.coluna} = h.CODIGO)`).join('\n\t\t'),
	busca: { textos: ['h.Descricao'], codigos: ['h.CODIGO'] },
	filtros: {
		ativo: filtroAtivo('h', 'horario'),
	},
	ordenacoes: {
		ativo: 'ativo', codigo: 'h.CODIGO', descricao: 'h.Descricao', minutos_semana: 'minutos_semana', dias_trabalhados: 'dias_trabalhados',
		qtd_celulas: 'qtd_celulas', qtd_recursos: 'qtd_recursos', ...Object.fromEntries(ht.DIAS.map((d) => [`min_${d.chave}`, `min_${d.chave}`])),
	},
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'h.CODIGO' },
		get ativo() { return { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativoSql('h', 'horario') }; },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'h.Descricao' },
		horas_semana: { rotulo: 'Horas por semana', grupo: 'Semana', tipo: 'numero', sql: `ROUND(${MIN_SEMANA()} / 60, 2)` },
		dias_trabalhados: { rotulo: 'Dias trabalhados na semana', grupo: 'Semana', tipo: 'numero', sql: DIAS_TRAB() },
		get qtd_celulas() { return { rotulo: 'Células de trabalho que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_CELULAS() }; },
		get qtd_recursos() { return { rotulo: 'Recursos que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_RECURSOS() }; },
		get sem_uso() { return { rotulo: 'Sem uso (nenhuma célula nem recurso)', grupo: 'Uso', tipo: 'sn', sql: `IF(${QTD_CELULAS()} + ${QTD_RECURSOS()} = 0, 'S', 'N')` }; },
		// Por dia: horas do dia e entrada/saída de cada turno
		...Object.fromEntries(ht.DIAS.flatMap((d) => [
			[`horas_${d.chave}`, { rotulo: `${d.nome}: horas do dia`, grupo: d.nome, tipo: 'numero', sql: `ROUND(${MIN_DIA(d)} / 60, 2)` }],
			...ht.TURNOS.flatMap((n) => [
				[`entrada_${d.chave}_${n}`, { rotulo: `${d.nome}: entrada do ${ROTULO_TURNO[n]} (HH:MM)`, grupo: d.nome, tipo: 'texto', sql: HORA(d, n, 'ENTRADA') }],
				[`saida_${d.chave}_${n}`, { rotulo: `${d.nome}: saída do ${ROTULO_TURNO[n]} (HH:MM)`, grupo: d.nome, tipo: 'texto', sql: HORA(d, n, 'SAIDA') }],
			]),
		])),
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Horário de trabalho', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		horas_semana: { rotulo: 'Horas por semana', grupo: 'Semana', tipo: 'horas', padrao: true, dado: 'minutos_semana', ordem: 'minutos_semana' },
		dias: { rotulo: 'Dias trabalhados', grupo: 'Semana', tipo: 'texto', padrao: true, dado: 'dias_texto', ordem: 'dias_trabalhados' },
		...Object.fromEntries(ht.DIAS.map((d) => [`horas_${d.chave}`, { rotulo: `Horas ${d.curto.toLowerCase()}.`, grupo: 'Horas por dia', tipo: 'horas', dado: `min_${d.chave}`, ordem: `min_${d.chave}` }])),
		qtd_celulas: { rotulo: 'Células', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_celulas', ordem: 'qtd_celulas' },
		qtd_recursos: { rotulo: 'Recursos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_recursos', ordem: 'qtd_recursos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Sem uso (nenhuma célula nem recurso)', definicao: { op: 'E', itens: [{ campo: 'sem_uso', operador: 'sim' }] } },
		{ nome: 'Trabalham no sábado', definicao: { op: 'E', itens: [{ campo: 'horas_sabado', operador: 'maior', valor: 0 }] } },
		{ nome: 'Trabalham no domingo', definicao: { op: 'E', itens: [{ campo: 'horas_domingo', operador: 'maior', valor: 0 }] } },
	],

	async montar(body, { v }) {
		const dados = { Descricao: v.texto('descricao', 'a descrição', { max: 150, obrigatorio: true }) };
		const semana = ht.lerSemana(body.dias && typeof body.dias === 'object' ? body.dias : {});
		semana.problemas.forEach((p) => v.problema(p));
		return { dados, listas: { semana } };
	},
	unico: { coluna: 'Descricao', mensagem: 'Já existe um horário de trabalho com esta descrição' },

	// Uma linha por dia: atualiza a existente (a de menor código) ou cria a que falta
	async gravarListas(codigo, { semana }, { executar, consultar }) {
		for (const d of ht.DIAS) {
			const linha = ht.colunasDoDia(semana.dias[d.chave]);
			const [existente] = await consultar(`SELECT MIN(CODIGO) c FROM ${PRODUCAO}.${d.tabela} WHERE ${d.coluna} = :codigo`, { codigo });
			const sets = Object.keys(linha);
			if (existente && existente.c) {
				await executar(`UPDATE ${PRODUCAO}.${d.tabela} SET ${sets.map((c) => `\`${c}\` = :${c}`).join(', ')} WHERE CODIGO = :linha_dia`, { ...linha, linha_dia: existente.c });
			} else {
				await executar(`INSERT INTO ${PRODUCAO}.${d.tabela} (${sets.map((c) => `\`${c}\``).join(', ')}, \`${d.coluna}\`) VALUES (${sets.map((c) => `:${c}`).join(', ')}, :codigo)`, { ...linha, codigo });
			}
		}
	},
	async excluirFilhos(lista, { executar }) {
		for (const d of ht.DIAS) await executar(`DELETE FROM ${PRODUCAO}.${d.tabela} WHERE ${d.coluna} IN (:lista)`, { lista });
	},
	async detalhar(r, { consultar }) {
		r.dias = {};
		for (const d of ht.DIAS) {
			const [linha] = await consultar(`SELECT * FROM ${PRODUCAO}.${d.tabela} WHERE ${d.coluna} = :codigo ORDER BY CODIGO LIMIT 1`, { codigo: r.codigo });
			r.dias[d.chave] = ht.turnosDaLinha(linha);
		}
	},

	usos: () => [
		{ nome: 'célula(s) de trabalho', sql: contar(`${PRODUCAO}.celulas_trab`, 'CALENDARIO = :codigo') },
		{ nome: 'recurso(s)', sql: contar(`${PRODUCAO}.recursos`, 'CALENDARIO = :codigo') },
	],
	rotulos: {
		ativo: 'Situação', descricao: 'Descrição',
		...Object.fromEntries(ht.DIAS.flatMap((d) => ht.TURNOS.map((n) => [`${d.chave}_${n}`, `${d.nome}: ${ht.NOMES_TURNO[n]}`]))),
	},
	paraLog: (r) => ({
		ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo',
		descricao: r.descricao,
		...Object.fromEntries(ht.DIAS.flatMap((d) => ht.TURNOS.map((n) => [`${d.chave}_${n}`, ht.textoTurno(r.dias && r.dias[d.chave] && r.dias[d.chave][n - 1])]))),
	}),
	descricao: (r) => r.descricao,
};
