const r = require('../../services/compras/solicitacao_compra');

const produto = { codigo: 10, descricao: 'Cimento CP II 50 kg', ativo: 'S', grade: 0, fracionavel: 'S' };

describe('Solicitação de compra: validação do item', () => {
	test('aceita item completo e arredonda a quantidade em 5 casas', () => {
		const { erros, item } = r.validarItem({ produto: '10', quantidade: '12,345678', data_expec_receb: '2026-12-01', observacao: '  Obra Bela Vista ' }, produto, { hoje: '2026-11-06' });
		expect(erros).toEqual([]);
		expect(item).toEqual({ produto: 10, quantidade: 12.34568, data_expec_receb: '2026-12-01', observacao: 'Obra Bela Vista' });
	});

	test('observação e quantidade obrigatórias; data esperada opcional', () => {
		const { erros, item } = r.validarItem({ produto: 10, quantidade: 0, observacao: '' }, produto, { hoje: '2026-11-06' });
		expect(erros).toEqual(['Produto: informe a quantidade (maior que zero).', 'Produto: informe a observação (para que é a compra).']);
		expect(item.data_expec_receb).toBeNull();
	});

	test('recusa produto inexistente, inativo, com grade e quantidade fracionada de unidade inteira', () => {
		expect(r.validarItem({ produto: 99, quantidade: 1, observacao: 'x' }, null).erros[0]).toMatch(/não encontrado/);
		expect(r.validarItem({ produto: 10, quantidade: 1, observacao: 'x' }, { ...produto, ativo: 'N' }).erros[0]).toMatch(/inativo/);
		expect(r.validarItem({ produto: 10, quantidade: 1, observacao: 'x' }, { ...produto, grade: 3 }).erros[0]).toMatch(/grade/);
		expect(r.validarItem({ produto: 10, quantidade: 1.5, observacao: 'x' }, { ...produto, fracionavel: 'N' }).erros[0]).toMatch(/inteira/);
		expect(r.validarItem({ produto: 10, quantidade: 2, observacao: 'x' }, { ...produto, fracionavel: 'N' }).erros).toEqual([]);
	});

	test('data esperada inválida ou anterior a hoje', () => {
		expect(r.validarItem({ produto: 10, quantidade: 1, observacao: 'x', data_expec_receb: '2026-13-40' }, produto).erros[0]).toMatch(/inválida/);
		expect(r.validarItem({ produto: 10, quantidade: 1, observacao: 'x', data_expec_receb: '2026-11-05' }, produto, { hoje: '2026-11-06' }).erros[0]).toMatch(/anterior a hoje/);
	});

	test('produto repetido na mesma inclusão', () => {
		expect(r.repetidos([{ produto: 1 }, { produto: 2 }, { produto: '1' }])).toEqual(['Produto 3: o produto 1 já está na linha 1. Some as quantidades numa linha só.']);
	});
});

describe('Solicitação de compra: situação, alteração e exclusão', () => {
	const aguardando = { codigo: 5, situacao: 'W', cotacao: 0, cotacao_item: 0 };
	const emCotacao = { ...aguardando, cotacao: 12 };

	test('alteração só aguardando e sem cotação', () => {
		expect(r.bloqueioAlteracao(aguardando)).toBe('');
		expect(r.bloqueioAlteracao(emCotacao)).toMatch(/cotação 12/);
		expect(r.bloqueioAlteracao({ ...aguardando, situacao: 'A' })).toMatch(/atendida/);
	});

	test('exclusão bloqueada por cotação (inclusive só pelo item da cotação); o caminho é rejeitar', () => {
		expect(r.bloqueioExclusao({ ...aguardando, situacao: 'R' })).toBe('');
		expect(r.bloqueioExclusao(emCotacao)).toMatch(/rejeite/);
		expect(r.bloqueioExclusao({ ...aguardando, cotacao_item: 7 })).toMatch(/cotação 7/);
	});

	test('atender/rejeitar só aguardando (mesmo em cotação); voltar só sem cotação', () => {
		expect(r.bloqueioSituacao(aguardando, 'A')).toBe('');
		expect(r.bloqueioSituacao(emCotacao, 'R')).toBe('');
		expect(r.bloqueioSituacao({ ...aguardando, situacao: 'R' }, 'A')).toMatch(/rejeitada/);
		expect(r.bloqueioSituacao(aguardando, 'W')).toMatch(/já está aguardando/);
		expect(r.bloqueioSituacao({ ...aguardando, situacao: 'A' }, 'W')).toBe('');
		expect(r.bloqueioSituacao({ ...emCotacao, situacao: 'A' }, 'W')).toMatch(/cotação 12/);
		expect(r.bloqueioSituacao(aguardando, 'X')).toMatch(/inválida/);
	});

	test('motivo da rejeição obrigatório e com limite', () => {
		expect(r.validarMotivo('  ').erro).toMatch(/motivo/);
		expect(r.validarMotivo('Produto descontinuado')).toEqual({ erro: '', motivo: 'Produto descontinuado' });
		expect(r.validarMotivo('x'.repeat(501)).erro).toMatch(/500/);
	});
});

describe('Solicitação de compra: notificações ao solicitante', () => {
	const lista = [
		{ codigo: 1, solicitante: 3, produto: 10, descricao: 'Cimento', motivo: 'Sem verba' },
		{ codigo: 2, solicitante: 3, produto: 11, descricao: 'Areia', motivo: 'Sem verba' },
		{ codigo: 3, solicitante: 4, produto: 12, descricao: 'Brita' },
		{ codigo: 4, solicitante: 9, produto: 13, descricao: 'Cal' }, // quem fez a ação: sem aviso
		{ codigo: 5, solicitante: 0, produto: 14, descricao: 'Tijolo' },
	];

	test('uma notificação por solicitante, sem avisar quem fez a ação', () => {
		const n = r.notificacoes(lista, 'R', { usuario: 9 });
		expect(n.map((x) => x.usuario)).toEqual([3, 4]);
		expect(n[0].dados).toMatchObject({ tipo: 'COMPRA', titulo: '2 solicitações de compra rejeitadas', link: 'purchase/purchase_requests' });
		expect(n[0].dados.mensagem).toMatch(/Motivo: Sem verba$/);
		expect(n[1].dados).toMatchObject({ titulo: 'Solicitação de compra 3 rejeitada', link: 'purchase/purchase_requests/view/3', registroTabela: 'solic_compra', registroId: 3 });
	});

	test('atendida pela cotação leva a origem; voltar para aguardando não avisa', () => {
		const [n] = r.notificacoes([lista[2]], 'A', { usuario: 1, origem: 'pela cotação 12 (orçamento 345)' });
		expect(n.dados.mensagem).toBe('Sua solicitação de compra 3 foi atendida pela cotação 12 (orçamento 345): 12 - Brita.');
		expect(r.notificacoes(lista, 'W')).toEqual([]);
	});
});
