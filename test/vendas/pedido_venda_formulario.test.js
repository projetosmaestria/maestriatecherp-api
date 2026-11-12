/*
 * GET /pedidos_venda/:id?formulario=1 (controllers/vendas/pedido_venda_formulario.js): dados do formulário do SAX Web com
 * os cadastros mesmo inativos. Banco não é acessado (montarSql e montar são puros).
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';

const { montar, montarSql, CAMPOS, CADASTROS } = require('../../controllers/vendas/pedido_venda_formulario');

const todas = (extra = []) => new Set([...Object.values(CAMPOS), 'OBSERVACOES2', 'CAMINHO_FOTOS', ...extra]);
function existentes({ semCadOrca = [] } = {}) {
	const e = { cad_orca: new Set([...todas()].filter((c) => !semCadOrca.includes(c))) };
	for (const [, tabela, banco, , pk, cols] of CADASTROS) e[`${banco}.${tabela}`] = new Set([pk, 'ATIVO', ...Object.values(cols)]);
	return e;
}

test('montarSql: cadastros por LEFT JOIN sem filtrar ATIVO, textos longos em latin1', () => {
	const sql = montarSql(existentes(), 'demo');
	expect(sql).toContain('FROM `demo_principal`.cad_orca c');
	expect(sql).toContain('LEFT JOIN `demo_publico`.`cad_clie`');
	expect(sql).toContain('LEFT JOIN `demo_principal`.`setores`');
	expect(sql).toContain('CONVERT(c.`OBSERVACOES2` USING latin1) AS `observacoes2`');
	expect(sql).not.toMatch(/ATIVO\s*=\s*'S'/);
	expect(sql).toContain('WHERE c.CODIGO = :codigo');
});

test('montarSql: coluna que não existe no banco do cliente fica de fora', () => {
	const sql = montarSql(existentes({ semCadOrca: ['BASE_FCPST', 'VALOR_FCPST'] }), 'demo');
	expect(sql).not.toContain('BASE_FCPST');
	expect(sql).toContain('`VALOR_FCP` AS `valor_fcp`');
});

test('montar: cadastro inativo vem com o nome e a marca de inativo; números, datas e presença da NF-e', () => {
	const f = montar({
		cliente_id: 9001, total_geral: '632.48', previsao_entrega: '1899-12-30', data_cadastro: '2026-11-11', contato: ' Ana ',
		indicador_presenca_indice: 6, consumidor_final: 'S',
		cliente__codigo: 9001, cliente__nome: ' Ipê Amarelo ', cliente__apelido: 'Ipê', cliente__ativo: 'N',
		filial__codigo: 11, filial__razao_social: 'Exemplo SP', filial__decimal_prod_unit_vendas: '4', filial__ativo: 'S',
		setor__codigo: null,
	});
	expect(f.cliente).toEqual({ codigo: 9001, nome: 'Ipê Amarelo', apelido: 'Ipê', ativo: 'N', inativo: true });
	expect(f.filial).toMatchObject({ codigo: 11, razao_social: 'Exemplo SP', decimal_prod_unit_vendas: 4, ativo: 'S', inativo: false });
	expect(f.setor).toBeNull();
	expect(f.total_geral).toBe(632.48);
	expect(f.previsao_entrega).toBe('');
	expect(f.data_cadastro).toBe('2026-11-11');
	expect(f.contato).toBe('Ana');
	expect(f.indicador_presenca).toBe(9);
	expect(f).not.toHaveProperty('indicador_presenca_indice');
	expect(f.consumidor_final).toBe('S');
	expect(montar(undefined)).toBeNull();
});
