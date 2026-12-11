/*
 * Acertos de estoque (Compras > Estoque > Acertos de estoque), sem banco:
 *   - histórico como o desktop (" ENTRADA"/" SAÍDA"), texto e leitura do estorno;
 *   - numeração: maior número entre ace_hist e mvto_produtos + 1, ace_hist gravado ANTES do movimento, nova tentativa
 *     na duplicidade; movimento pela rotina única (TIPO A, CHAVE 0, ITEM, GRADE, lotes) e tudo ou nada;
 *   - balanço aberto / encerrado depois do movimento (nulo = todas as marcas, grupos e setores);
 *   - linha do Novo acerto: unidade padrão de entrada/saída, quantidade > 0, fracionável, casas, lotes, grade, custo;
 *   - controller: permissões 049, setor de empresa não liberada, estorno duplo e estorno de um estorno.
 * Rodar: npx jest test/estoque/acerto_estoque
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({ movimentarVarios: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));

const estoque = require('../../services/estoque/movimento');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const acerto = require('../../services/estoque/acerto');
const balanco = require('../../services/estoque/balanco');
const controller = require('../../controllers/compra/acerto_estoque');

const { prepararLinha, unidadePadrao } = controller._teste;

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

/** Transação falsa para o serviço de acerto: maiores números e duplicidade simulada. */
function transacao({ maxAce = 0, maxMvto = 0, duplicar = 0 } = {}) {
	const st = { ace: [], ordem: [], duplicar };
	const query = jest.fn(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		const r = opcoes.replacements || {};
		if (/MAX\(ITEM\), 0\) n FROM `teste_principal`\.ace_hist/.test(s)) { st.ordem.push('max_ace'); return [{ n: Math.max(maxAce, ...st.ace.map((a) => a.item)) }]; }
		if (/MAX\(ITEM\), 0\) n FROM `teste_principal`\.mvto_produtos/.test(s)) { st.ordem.push('max_mvto'); return [{ n: maxMvto }]; }
		if (/INSERT INTO `teste_principal`\.ace_hist/.test(s)) {
			st.ordem.push(`ace:${r.item}`);
			if (st.duplicar > 0) { st.duplicar--; maxAce = r.item; const e = new Error('dup'); e.parent = { code: 'ER_DUP_ENTRY' }; throw e; }
			st.ace.push({ ...r });
			return [];
		}
		throw new Error(`consulta inesperada: ${s.slice(0, 120)}`);
	});
	return { transaction: { sequelize: { query } }, st };
}

describe('histórico do acerto', () => {
	test('texto com ENTRADA/SAÍDA no fim, como o desktop', () => {
		expect(acerto.historicoGravado('  Inventário de maio ', 'E')).toBe('Inventário de maio ENTRADA');
		expect(acerto.historicoGravado('Avaria', 'S')).toBe('Avaria SAÍDA');
	});
	test('estorno: texto e leitura do nº estornado', () => {
		const t = acerto.historicoGravado(acerto.textoEstorno(123, ' digitado errado '), 'S');
		expect(t).toBe('Estorno do acerto 123: digitado errado SAÍDA');
		expect(acerto.estornoDe(t)).toBe(123);
		expect(acerto.estornoDe('Inventário ENTRADA')).toBeNull();
		expect(acerto.estornoDe('Estorno do acerto 12: x')).toBe(12);
	});
});

describe('gravação: numeração, histórico e rotina única', () => {
	const linha = (extra = {}) => ({
		produto: 50, entSai: 'E', quantidade: 2, unidade: { sigla: 'CX', item: 2, fatorQtde: 12, fatorVal: 12 }, custoMedio: 3.5, ultCusto: 4,
		grade: 7, historico: 'Inventário ENTRADA', opcaoGrade: true, ...extra,
	});

	beforeEach(() => {
		estoque.movimentarVarios.mockImplementation(async (lista) => lista.map((m, i) => ({ codigo: 900 + i, saldoAntes: 1, saldoDepois: 3, lotes: [], avisos: [] })));
	});

	test('nº = maior entre ace_hist e mvto_produtos + 1; ace_hist antes do movimento, com trava na ordem fixa', async () => {
		const { transaction, st } = transacao({ maxAce: 1170, maxMvto: 1171 });
		const r = await acerto.gravar([linha(), linha({ produto: 51, entSai: 'S', historico: 'Inventário SAÍDA', opcaoGrade: false })], { transaction, setor: 3, usuario: 12 });
		expect(r.map((x) => x.item)).toEqual([1172, 1173]);
		expect(st.ordem).toEqual(['max_ace', 'max_mvto', 'ace:1172', 'max_ace', 'max_mvto', 'ace:1173']);
		expect(st.ace[0]).toMatchObject({ item: 1172, historico: 'Inventário ENTRADA', usuario: 12, setor: 3, grade: 'S' });
		expect(st.ace[1].grade).toBe('N');
		const [movs, opcoes] = estoque.movimentarVarios.mock.calls[0];
		expect(opcoes.transaction).toBe(transaction);
		expect(movs[0]).toMatchObject({
			tipo: 'A', chave: 0, item: 1172, entSai: 'E', produto: 50, setor: 3, quantidade: 2, unidade: 'CX', itemUnid: 2, fatorQtde: 12, fatorVal: 12,
			custoMedio: 3.5, ultCusto: 4, colunas: { GRADE: 7 }, documento: { tipo: 'ACERTO', chave: 0, item: 1172 },
		});
		expect(movs[0].lotes).toBeUndefined();
		expect(r[0]).toMatchObject({ item: 1172, mvto: 900, saldoAntes: 1, saldoDepois: 3 });
	});

	test('duplicidade do nº (outra gravação ao mesmo tempo): tenta o seguinte', async () => {
		const { transaction, st } = transacao({ maxAce: 10, maxMvto: 10, duplicar: 1 });
		const r = await acerto.gravar([linha()], { transaction, setor: 1, usuario: 1 });
		expect(r[0].item).toBe(12);
		expect(st.ordem.filter((o) => o.startsWith('ace:'))).toEqual(['ace:11', 'ace:12']);
	});

	test('lotes vão para a rotina (que confere soma, saldo do lote e cria o lote novo)', async () => {
		const { transaction } = transacao();
		await acerto.gravar([linha({ lotes: [{ lote: 'L1', quantidade: 2 }] })], { transaction, setor: 1 });
		expect(estoque.movimentarVarios.mock.calls[0][0][0].lotes).toEqual([{ lote: 'L1', quantidade: 2 }]);
	});

	test('tudo ou nada: o erro da rotina (saldo negativo, lote) sobe e a transação é desfeita por quem chama', async () => {
		const { ErroEstoque } = require('../../services/estoque/erro');
		estoque.movimentarVarios.mockRejectedValueOnce(new ErroEstoque(422, 'Estoque insuficiente'));
		const { transaction } = transacao();
		await expect(acerto.gravar([linha(), linha()], { transaction, setor: 1 })).rejects.toThrow('Estoque insuficiente');
	});

	test('exige transação e ao menos uma linha', async () => {
		await expect(acerto.gravar([linha()], {})).rejects.toThrow(/transação/);
		await expect(acerto.gravar([], { transaction: transacao().transaction })).rejects.toThrow(/ao menos um produto/);
	});
});

describe('balanço de inventário', () => {
	beforeEach(() => principal.query.mockReset());

	test('aberto da marca/grupo/setor (nulo vale como todas) bloqueia', async () => {
		principal.query.mockResolvedValueOnce([{ CODIGO: 7, MARCA: null, GRUPO: null, SETOR: 5 }]);
		const msg = await balanco.bloqueio({ marca: 2, grupo: 3, setor: 5 });
		expect(msg).toBe('Há um balanço de inventário aberto (nº 7) para o setor 5: não é possível movimentar o estoque até ele ser encerrado.');
		const sql = principal.query.mock.calls[0][0];
		expect(sql).toMatch(/SITUACAO = 'A'/);
		expect(sql).toMatch(/\((b\.)?MARCA IS NULL OR (b\.)?MARCA = 0 OR (b\.)?MARCA = :marca\)/);
		expect(sql).toMatch(/\((b\.)?SETOR IS NULL OR (b\.)?SETOR = 0 OR (b\.)?SETOR = :setor\)/);
	});

	test('encerrado depois do momento do movimento bloqueia (retroativo); sem balanço, libera', async () => {
		principal.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ CODIGO: 9, MARCA: 0, GRUPO: 4, SETOR: null, DATA_ENCER: '2026-11-10', HORA_ENCER: '08:00' }]);
		expect(await balanco.bloqueio({ marca: 1, grupo: 4, setor: 1 })).toMatch(/encerramento do balanço nº 9 \(10\/11\/2026 08:00\) de o grupo 4/);
		principal.query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
		expect(await balanco.bloqueio({ marca: 1, grupo: 4, setor: 1 })).toBeNull();
	});

	test('balanço geral (tudo nulo) cita todas as marcas, grupos e setores', () => {
		expect(balanco.alcance({ MARCA: null, GRUPO: null, SETOR: null })).toBe('todas as marcas, grupos e setores');
		expect(balanco.alcance({ MARCA: 3, GRUPO: 0, SETOR: 2 })).toBe('a marca 3 e o setor 2');
	});
});

describe('linha do Novo acerto', () => {
	const unidades = [
		{ id: 8, item: 1, sigla: 'UN', fator_qtde: 1, fator_val: 1, padr_ent: 'N', padr_sai: 'S', fracionavel: 'N' },
		{ id: 9, item: 2, sigla: 'MIL', fator_qtde: 1000, fator_val: 1000, padr_ent: 'S', padr_sai: 'N', fracionavel: 'S' },
	];
	const produto = {
		codigo: 8, descricao: 'Bloco', ativo: 'S', controla_lote: 'N', grade: 0, marca: 1, grupo: 2, custo_medio: 0.5, ult_custo: 0.6, indexado: 'N',
		unidades: { E: unidadePadrao(unidades, 'E'), S: unidadePadrao(unidades, 'S') },
	};
	const preparar = (it, p = produto, extra = {}) => prepararLinha(it, p, { casas: 2, indice: 0, historico: 'Contagem', n: 1, ...extra });

	test('unidade padrão de entrada na entrada e de saída na saída; sem unidade, UND fator 1', () => {
		expect(preparar({ ent_sai: 'E', quantidade: '1,5' }).linha.unidade).toEqual({ sigla: 'MIL', item: 2, fatorQtde: 1000, fatorVal: 1000 });
		expect(preparar({ ent_sai: 'S', quantidade: 24 }).linha.unidade).toEqual({ sigla: 'UN', item: 1, fatorQtde: 1, fatorVal: 1 });
		expect(unidadePadrao([], 'E')).toMatchObject({ sigla: 'UND', item: 0, fator_qtde: 1 });
	});

	test('histórico com o sufixo, grade do produto ou da grade carregada, custo × índice só no indexado', () => {
		const r = preparar({ ent_sai: 'S', quantidade: 3 }, { ...produto, grade: 4 });
		expect(r.problemas).toEqual([]);
		expect(r.linha).toMatchObject({ historico: 'Contagem SAÍDA', grade: 4, opcaoGrade: false, custoMedio: 0.5, ultCusto: 0.6 });
		expect(preparar({ ent_sai: 'E', quantidade: 1, da_grade: true, grade: 9 }).linha).toMatchObject({ grade: 9, opcaoGrade: true });
		expect(prepararLinha({ ent_sai: 'E', quantidade: 1 }, { ...produto, indexado: 'S' }, { casas: 2, indice: 2, historico: 'x', n: 1 }).linha.custoMedio).toBe(1);
	});

	test('quantidade > 0 (o desktop aceitava zero), inteira em unidade não fracionável e no máximo as casas da empresa', () => {
		expect(preparar({ ent_sai: 'E', quantidade: 0 }).problemas[0]).toMatch(/maior que zero/);
		expect(preparar({ ent_sai: 'S', quantidade: 1.5 }).problemas[0]).toMatch(/número inteiro/);
		expect(preparar({ ent_sai: 'E', quantidade: 1.555 }).problemas[0]).toMatch(/no máximo 2 casas/);
		expect(preparar({ ent_sai: 'X', quantidade: 1 }).problemas[0]).toMatch(/entrada ou saída/);
		expect(prepararLinha({ ent_sai: 'E', quantidade: 1 }, null, { casas: 2, indice: 0, historico: 'x', n: 3 }).problemas[0]).toBe('Linha 3: escolha um produto existente.');
	});

	test('lotes obrigatórios no produto que controla (também da grade) e recusados no que não controla', () => {
		const comLote = { ...produto, controla_lote: 'S' };
		expect(preparar({ ent_sai: 'E', quantidade: 2, da_grade: true }, comLote).problemas[0]).toMatch(/controla lote\/série; informe os lotes/);
		expect(preparar({ ent_sai: 'E', quantidade: 2, lotes: [{ lote: 'A', quantidade: 2 }] }, comLote).linha.lotes).toEqual([{ lote: 'A', quantidade: 2 }]);
		expect(preparar({ ent_sai: 'E', quantidade: 2, lotes: [{ lote: 'A', quantidade: 2 }] }).problemas[0]).toMatch(/não controla lote/);
	});

	test('produto inativo é aceito (o aviso vai na resposta)', () => {
		const r = preparar({ ent_sai: 'E', quantidade: 1 }, { ...produto, ativo: 'N' });
		expect(r.problemas).toEqual([]);
		expect(r.linha.ativo).toBe('N');
	});
});

describe('controller: permissões, filiais e estorno', () => {
	beforeEach(() => {
		principal.query.mockReset();
		helper.verificarPermissao.mockReset();
		helper.verificarPermissao.mockResolvedValue(true);
		filiais.condicao.mockReset();
		filiais.condicao.mockResolvedValue('');
	});

	test('sem 049.01 a listagem responde 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ userId: 5, query: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/049 - Acertos de estoque &gt; 049.01 - Consultar/);
	});

	test('sem 049.02 o novo acerto e o estorno respondem 403', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '049.02');
		const res = resposta();
		await controller.criar({ userId: 5, body: {} }, res);
		expect(res.statusCode).toBe(403);
		const res2 = resposta();
		await controller.estornar({ userId: 5, params: { item: 1 }, body: {} }, res2);
		expect(res2.statusCode).toBe(403);
		expect(res2.corpo.message).toMatch(/049.02 - Novo/);
	});

	test('setores: empresas liberadas e setores vinculados ao usuário', async () => {
		filiais.condicao.mockResolvedValue(' AND s.FILIAL IN (2)');
		principal.query
			.mockResolvedValueOnce([{ setor: 4 }, { setor: 6 }]) // setores_vendedor
			.mockResolvedValueOnce([{ codigo: 4, nome: 'Loja', filial: 2 }]);
		const res = resposta();
		await controller.setores({ userId: 5, supervisor: 'N', query: {} }, res);
		const sql = principal.query.mock.calls[1][0];
		expect(sql).toMatch(/s\.ATIVO = 'S' AND s\.FILIAL IN \(2\) AND s\.CODIGO IN \(4,6\)/);
		expect(res.corpo.data).toEqual([{ codigo: 4, nome: 'Loja', filial: 2 }]);
	});

	test('supervisor não sofre a restrição de setores vinculados', async () => {
		principal.query.mockResolvedValueOnce([]);
		await controller.setores({ userId: 1, supervisor: 'S', query: {} }, resposta());
		expect(principal.query).toHaveBeenCalledTimes(1);
		expect(principal.query.mock.calls[0][0]).not.toMatch(/setores_vendedor|CODIGO IN/);
	});

	test('acerto de setor de empresa não liberada: 404', async () => {
		filiais.condicao.mockResolvedValue(' AND s.FILIAL IN (2)');
		principal.query.mockResolvedValueOnce([]) // setores_vendedor (nenhum)
			.mockResolvedValueOnce([]); // acerto fora das empresas liberadas
		const res = resposta();
		await controller.detalhe({ userId: 5, supervisor: 'N', params: { item: 7 } }, res);
		expect(res.statusCode).toBe(404);
		expect(principal.query.mock.calls[1][0]).toMatch(/AND s\.FILIAL IN \(2\)/);
	});

	test('estorno duplo e estorno de um estorno: 409', async () => {
		principal.query.mockResolvedValueOnce([{ item: 4, estornado_por: 12, estorno_de: null }]);
		const res = resposta();
		await controller.estornar({ userId: 1, supervisor: 'S', params: { item: 4 }, body: { motivo: 'x' } }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toBe('O acerto 4 já foi estornado pelo acerto 12.');
		principal.query.mockResolvedValueOnce([{ item: 12, estornado_por: null, estorno_de: 4 }]);
		const res2 = resposta();
		await controller.estornar({ userId: 1, supervisor: 'S', params: { item: 12 }, body: { motivo: 'x' } }, res2);
		expect(res2.statusCode).toBe(409);
		expect(res2.corpo.message).toMatch(/é o estorno do acerto 4/);
	});

	test('estorno exige o motivo', async () => {
		principal.query.mockResolvedValueOnce([{ item: 4, estornado_por: null, estorno_de: null }]);
		const res = resposta();
		await controller.estornar({ userId: 1, supervisor: 'S', params: { item: 4 }, body: { motivo: '  ' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Informe o motivo do estorno.');
	});

	test('novo acerto: setor, histórico e linhas pendentes numa só resposta (422); linhas da grade sem quantidade ficam de fora', async () => {
		const res = resposta();
		await controller.criar({ userId: 1, supervisor: 'S', body: { setor: 0, historico: ' ', itens: [{ produto: 3, ent_sai: 'E', quantidade: 0, da_grade: true }] } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas).toEqual(['Escolha o setor do acerto.', 'Informe o histórico do acerto (o motivo).', 'Informe ao menos um produto com quantidade maior que zero.']);
	});
});
