import { DocDefinition } from './types';

const ISSUED_AT = '16 de dezembro de 2026';
const VERSION = '1.0';

// ===========================================================================
// MANUAL COMPLETO
// ===========================================================================

export const MANUAL: DocDefinition = {
  meta: {
    title: 'Manual do Usuário',
    subtitle:
      'Guia completo de utilização e operação do Agro Real Gestão: estoque, pedidos, vendedores, WhatsApp com inteligência artificial, relatórios e rotinas do dia a dia.',
    version: VERSION,
    issuedAt: ISSUED_AT,
    fileNameBase: 'manual-usuario-agro-real',
    includeToc: true,
  },
  blocks: [
    // --------------------------------------------------------------------- 1
    { type: 'h1', text: '1. Visão geral' },

    { type: 'h2', text: '1.1 O que é o Agro Real Gestão' },
    {
      type: 'p',
      text: 'O Agro Real Gestão é o sistema web da Agro Real Comércio e Representação Agropecuária para organizar a operação comercial e o controle de estoque em um único lugar. Ele reúne catálogo de produtos, saldos de estoque, pedidos, faturamento, clientes, vendedores, relatórios e a recepção de solicitações enviadas por WhatsApp.',
    },
    { type: 'h2', text: '1.2 Principais benefícios' },
    { type: 'bullet', text: 'Centraliza produtos, clientes, pedidos e estoque, evitando planilhas paralelas e divergências.' },
    { type: 'bullet', text: 'Controla o estoque com histórico de cada movimentação e bloqueio de saldo negativo.' },
    { type: 'bullet', text: 'Permite que o vendedor envie pedidos e movimentações por mensagem de texto ou áudio no WhatsApp.' },
    { type: 'bullet', text: 'Usa inteligência artificial para interpretar as mensagens, sempre com conferência e aprovação do administrador antes de qualquer alteração.' },
    { type: 'bullet', text: 'Gera relatórios gerenciais em PDF, Excel e CSV e documentos com a identidade visual da empresa.' },
    { type: 'bullet', text: 'Registra auditoria das operações administrativas e financeiras relevantes.' },

    { type: 'h2', text: '1.3 Como o sistema organiza as informações' },
    {
      type: 'p',
      text: 'Os dados ficam agrupados por assunto: produtos e saldos de estoque, clientes, fornecedores, pedidos e seus itens, movimentações de estoque, lançamentos financeiros, equipe (usuários e vendedores) e registros de auditoria. Cada pedido está ligado a um cliente e a um vendedor; cada movimentação de estoque está ligada a um produto.',
    },
    {
      type: 'note',
      title: 'Sobre este manual',
      text: 'Este documento descreve apenas as funcionalidades disponíveis no sistema entregue. Menus diferentes podem aparecer de acordo com o seu perfil de acesso (Administrador, Vendedor, Estoquista ou Faturamento).',
    },

    { type: 'h2', text: '1.4 Funcionalidades principais em resumo' },
    {
      type: 'table',
      headers: ['Módulo', 'O que faz'],
      rows: [
        ['Dashboard', 'Resume pedidos, faturamento, vendas, alertas de estoque, movimentações e solicitações do WhatsApp.'],
        ['Catálogo / Produtos', 'Consulta e cadastro de produtos, preços, unidades e classificação operacional.'],
        ['Estoque', 'Entradas, saídas, transferências, ajustes, implantação inicial e histórico de movimentações.'],
        ['Pedidos / Faturamento', 'Registro de pedidos, reserva de estoque, fila fiscal, baixa no faturamento e entregas parciais.'],
        ['Clientes / Fornecedores', 'Cadastros comerciais e carteira por vendedor.'],
        ['WhatsApp + IA', 'Recebe texto ou áudio, transcreve, interpreta, propõe e submete à aprovação administrativa.'],
        ['Relatórios / Importação', 'Dezenove tipos de relatório, exportações e importação de planilhas com prévia.'],
        ['Financeiro', 'Lançamentos, contas bancárias, metas e demonstrativos.'],
        ['Usuários e Permissões', 'Cadastro da equipe, telefones de WhatsApp, perfis e alçadas.'],
        ['Auditoria / Configurações', 'Consulta de registros de auditoria e parâmetros operacionais.'],
      ],
    },

    // --------------------------------------------------------------------- 2
    { type: 'h1', text: '2. Primeiro acesso' },

    { type: 'h2', text: '2.1 Como acessar' },
    {
      type: 'p',
      text: 'O acesso é feito pelo navegador, na página do sistema fornecida pela Agro Real, e exige uma conta Google corporativa autorizada pelo administrador.',
    },
    { type: 'numbered', text: 'Abra o endereço do sistema no navegador (Chrome, Edge ou Firefox atualizados).' },
    { type: 'numbered', text: 'Clique em Entrar com Google.' },
    { type: 'numbered', text: 'Escolha a conta Google cadastrada para você pela administração.' },
    { type: 'numbered', text: 'Autorize o acesso. Em seguida o painel inicial será aberto conforme o seu perfil.' },

    { type: 'h2', text: '2.2 Navegação pelos menus' },
    {
      type: 'p',
      text: 'O menu lateral (ou inferior, em telas de celular) reúne os módulos disponíveis para o seu perfil. Ao clicar em um item, a tela correspondente é aberta sem sair da página.',
    },
    { type: 'bullet', text: 'Administrador: acessa todos os módulos, incluindo usuários, auditoria, configurações e aprovação de solicitações do WhatsApp.' },
    { type: 'bullet', text: 'Vendedor: acessa dashboard, catálogo, novo pedido, pedidos e clientes.' },
    { type: 'bullet', text: 'Estoquista: acessa dashboard, controle de estoque, catálogo e relatórios.' },
    { type: 'bullet', text: 'Faturamento: acessa dashboard, faturamento, financeiro, pedidos, clientes, catálogo e relatórios.' },

    { type: 'h2', text: '2.3 Sair da conta e manter as credenciais seguras' },
    { type: 'bullet', text: 'Use o botão de sair no cabeçalho ao terminar, principalmente em computadores compartilhados.' },
    { type: 'bullet', text: 'Nunca compartilhe sua senha do Google nem deixe a sessão aberta em máquinas de terceiros.' },
    { type: 'bullet', text: 'O sistema não armazena sua senha: a autenticação é feita pelo Google.' },

    { type: 'h2', text: '2.4 Recuperação de acesso' },
    {
      type: 'p',
      text: 'O sistema não possui uma tela própria de recuperação de senha: a conta é gerenciada pelo Google. Se você esqueceu a senha, recupere-a na página do Google. Se a mensagem indicar que a conta não está autorizada, procure o administrador do sistema para que seu e-mail seja cadastrado na equipe.',
    },

    // --------------------------------------------------------------------- 3
    { type: 'h1', text: '3. Dashboard' },
    {
      type: 'p',
      text: 'O Dashboard (Painel Executivo) resume a operação. Ele respeita o filtro de período e o seu perfil de acesso.',
    },

    { type: 'h2', text: '3.1 Filtro de período' },
    {
      type: 'p',
      text: 'No topo do painel, selecione Todo o histórico, Mês atual, Últimos 30 dias ou Últimos 7 dias. Os indicadores e gráficos são recalculados para o período escolhido.',
    },

    { type: 'h2', text: '3.2 Indicadores (cartões)' },
    {
      type: 'table',
      headers: ['Indicador', 'Significado'],
      rows: [
        ['Pedidos Registrados (Ativos)', 'Valor total dos pedidos ativos no período e quantidade de pedidos, com quantos estão em análise ou aguardando disponibilidade.'],
        ['Aguardando Faturamento', 'Valor e quantidade de pedidos prontos na fila fiscal.'],
        ['Vendas Faturadas / Concluídas', 'Receita já faturada somada à das vendas concluídas, com os totais separados.'],
        ['Alertas de Estoque Próprio', 'Quantidade de produtos próprios abaixo do mínimo somada aos zerados ou ainda não implantados.'],
      ],
    },
    {
      type: 'note',
      title: 'Como interpretar',
      text: 'Valores de "pedidos registrados" representam carteira (ainda não necessariamente faturada). A receita realizada aparece apenas em "Vendas Faturadas / Concluídas". Os cartões de pedidos e receita mostram a variação percentual em relação ao período anterior de mesma duração, quando um período está selecionado.',
    },

    { type: 'h2', text: '3.3 Gráficos' },
    {
      type: 'table',
      headers: ['Gráfico', 'O que mostra', 'Fonte'],
      rows: [
        ['Desempenho Comercial por Vendedor', 'Compara pedidos registrados e receita faturada/concluída por vendedor.', 'Pedidos e itens'],
        ['Entradas e Saídas de Estoque por Período', 'Volume físico movimentado mês a mês, separando entradas, saídas e ajustes/transferências.', 'Movimentações de estoque'],
        ['Pedidos por Status', 'Distribuição da carteira pelos estados reais do pedido (enviado, em análise, faturado, recusado etc.).', 'Pedidos'],
        ['Saldo de Estoque Próprio por Categoria', 'As categorias com maior saldo físico somado dos produtos ativos.', 'Produtos'],
        ['Solicitações de Estoque via WhatsApp', 'Somente administradores: pendentes, esclarecimento, aprovadas, rejeitadas, falhas e atividade por vendedor.', 'Integração WhatsApp'],
      ],
    },
    {
      type: 'note',
      text: 'O gráfico de movimentações usa as movimentações carregadas em tempo real (até 2.000 registros mais recentes). Em históricos longos, períodos antigos podem estar incompletos; o aviso aparece no próprio painel.',
    },

    { type: 'h2', text: '3.4 Listas operacionais' },
    { type: 'bullet', text: 'Últimos Pedidos Comerciais: os seis pedidos mais recentes com status, fluxo de faturamento e total.' },
    { type: 'bullet', text: 'Atenção no Estoque Próprio: os produtos com saldo abaixo do mínimo ou ainda não implantados.' },

    // --------------------------------------------------------------------- 4
    { type: 'h1', text: '4. Produtos e estoque' },

    { type: 'h2', text: '4.1 Consultando produtos' },
    {
      type: 'p',
      text: 'No menu Catálogo, consulte os produtos ativos com foto, nome, código, preço de venda e disponibilidade. A busca e os filtros ajudam a localizar um item. O módulo Produtos (administrador) mostra também itens inativos e permite editar o cadastro.',
    },

    { type: 'h2', text: '4.2 Cadastro e edição de produtos (administrador)' },
    { type: 'numbered', text: 'Abra Produtos e clique em Cadastrar Produto (ou edite um item existente).' },
    { type: 'numbered', text: 'Preencha código interno, SKU, nome comercial, categoria, marca/fabricante, unidade, preço de venda, estoque mínimo, fornecedor e classificação operacional.' },
    { type: 'numbered', text: 'Defina se o produto está ativo. Produtos inativos não aparecem para venda.' },
    { type: 'numbered', text: 'Salve. O sistema valida os campos obrigatórios antes de gravar.' },
    {
      type: 'note',
      title: 'Classificação operacional',
      text: 'ESTOQUE_PRÓPRIO controla saldo físico; SOB_ENCOMENDA representa demanda de compra; REPRESENTAÇÃO e TERCEIRO não movimentam o estoque físico da Agro Real. A classificação define como o produto se comporta em pedidos e no faturamento.',
    },

    { type: 'h2', text: '4.3 Entradas, saídas e ajustes' },
    {
      type: 'p',
      text: 'No menu Estoque (Estoquista ou Administrador), registre movimentações:',
    },
    {
      type: 'table',
      headers: ['Operação', 'Quando usar'],
      rows: [
        ['Implantação de Estoque Inicial', 'Uma única vez por produto, após a contagem física.'],
        ['Entrada por Recebimento', 'Chegada de mercadoria do fornecedor.'],
        ['Saída Operacional Autorizada', 'Retirada autorizada que não passa por pedido.'],
        ['Transferência entre Depósitos', 'Movimento entre o Depósito Matriz BR-040 e o Depósito Técnico Secundário.'],
        ['Ajuste de Inventário', 'Correção do saldo após conferência física; exige justificativa e saldo alvo.'],
      ],
    },
    { type: 'numbered', text: 'Escolha a operação, o produto e a quantidade.' },
    { type: 'numbered', text: 'Preencha documento de referência e justificativa (obrigatória para rastreabilidade).' },
    { type: 'numbered', text: 'Confirme. O sistema recalcula o saldo e bloqueia operações que gerariam saldo negativo.' },

    { type: 'h2', text: '4.4 Consultando saldos e histórico' },
    {
      type: 'p',
      text: 'A lista de produtos mostra físico, reservado e disponível. Em Estoque, o histórico de movimentações traz data, produto, tipo, quantidade e saldo anterior/posterior de cada operação, com filtros por produto, categoria, tipo e período.',
    },

    { type: 'h2', text: '4.5 Unidades, quantidades e alertas' },
    { type: 'bullet', text: 'Use sempre a unidade cadastrada do produto (UN, KG, LT, GL, MT, CX…).' },
    { type: 'bullet', text: 'O saldo disponível é o físico menos o reservado por pedidos.' },
    { type: 'bullet', text: 'Produtos abaixo do mínimo aparecem no dashboard e na tela de estoque para reposição.' },

    { type: 'h2', text: '4.6 Corrigindo erros' },
    {
      type: 'p',
      text: 'Movimentações confirmadas não são editadas: para corrigir, registre um ajuste de inventário (com justificativa) ou uma operação inversa (entrada após saída indevida). Cadastros de produto podem ser editados pelo administrador. Contate o administrador se precisar de uma correção que seu perfil não permite.',
    },
    {
      type: 'note',
      title: 'Exemplo fictício',
      text: 'O produto "BICO INJETOR VERDE" tem Estoques: físico 24, reservado 5, disponível 19. Uma saída de 3 resulta em físico 21, reservado 5 e disponível 16. Uma tentativa de saída de 25 seria bloqueada por saldo insuficiente.',
    },

    // --------------------------------------------------------------------- 5
    { type: 'h1', text: '5. Pedidos' },

    { type: 'h2', text: '5.1 Registrando um pedido' },
    { type: 'numbered', text: 'Abra Novo Pedido.' },
    { type: 'numbered', text: 'Selecione o cliente cadastrado.' },
    { type: 'numbered', text: 'Adicione os produtos e as quantidades desejadas.' },
    { type: 'numbered', text: 'Informe a condição de pagamento, o desconto (se houver) e a justificativa do desconto.' },
    { type: 'numbered', text: 'Revise o resumo e clique para enviar o pedido (ou salve como rascunho).' },
    {
      type: 'p',
      text: 'Ao enviar, o sistema valida descontos, reserva o estoque dos itens de estoque próprio quando há saldo e classifica o fluxo de faturamento (Agro Real, representação direta, terceiro ou misto).',
    },

    { type: 'h2', text: '5.2 Estados do pedido' },
    {
      type: 'table',
      headers: ['Status', 'Significado'],
      rows: [
        ['Rascunho', 'Ainda pode ser editado pelo vendedor.'],
        ['Enviado', 'Aguardando triagem.'],
        ['Em análise', 'Em conferência comercial.'],
        ['Aguardando disponibilidade', 'Falta estoque ou produto sob encomenda.'],
        ['Aguardando faturamento', 'Pronto para a fila fiscal.'],
        ['Faturado', 'Documento fiscal emitido.'],
        ['Concluído', 'Venda finalizada.'],
        ['Recusado / Cancelado', 'Encerrado sem prosseguir (com justificativa).'],
      ],
    },

    { type: 'h2', text: '5.3 Relação com o estoque' },
    { type: 'bullet', text: 'Reserva: ao enviar o pedido, a quantidade fica reservada (não é baixa definitiva).' },
    { type: 'bullet', text: 'Baixa definitiva: acontece no faturamento, com o documento fiscal/protocolo registrado.' },
    { type: 'bullet', text: 'Cancelamento/devolução libera a reserva.' },
    { type: 'bullet', text: 'Pedido aprovado por WhatsApp NÃO baixa estoque: a baixa ocorre no faturamento.' },

    { type: 'h2', text: '5.4 Evitando duplicidades' },
    {
      type: 'p',
      text: 'Antes de criar um pedido, verifique a lista de pedidos do cliente. O sistema impede aprovações repetidas da mesma solicitação do WhatsApp: ao tentar revisar duas vezes, a segunda é recusada com a informação de que a solicitação já foi encerrada.',
    },

    // --------------------------------------------------------------------- 6
    { type: 'h1', text: '6. Vendedores e usuários' },

    { type: 'h2', text: '6.1 Quem é quem' },
    {
      type: 'table',
      headers: ['Perfil', 'Responsabilidade'],
      rows: [
        ['Administrador', 'Acesso completo: cadastros, aprovações, auditoria, configurações e usuários.'],
        ['Vendedor', 'Emite pedidos, consulta catálogo, clientes e seus próprios pedidos.'],
        ['Estoquista', 'Movimenta e confere o estoque.'],
        ['Faturamento', 'Processa a fila fiscal e o financeiro operacional.'],
      ],
    },
    {
      type: 'note',
      text: 'Um "vendedor" é um colaborador do cadastro da equipe (staff_directory), com código funcional e telefone. Um "usuário" é a conta Google que faz login. O mesmo colaborador pode ter um número de WhatsApp associado para enviar solicitações.',
    },

    { type: 'h2', text: '6.2 Acompanhando resultados' },
    {
      type: 'p',
      text: 'O dashboard mostra desempenho por vendedor (carteira registrada e receita realizada) e os relatórios permitem filtrar por vendedor. Na tela de solicitações do WhatsApp (administrador), o painel mostra a atividade de cada vendedor identificado.',
    },

    { type: 'h2', text: '6.3 Atribuição de operações' },
    {
      type: 'p',
      text: 'Cada pedido registra o vendedor responsável. Cada mensagem do WhatsApp é atribuída ao vendedor dono do número que enviou — nunca ao nome exibido no perfil do WhatsApp. Números desconhecidos são bloqueados e entram em fila de análise.',
    },

    { type: 'h2', text: '6.4 Administrando acessos' },
    { type: 'numbered', text: 'Como administrador, abra Usuários, Vendedores & Permissões.' },
    { type: 'numbered', text: 'Cadastre ou edite um colaborador: nome, e-mail Google, perfil, região e alçada de desconto.' },
    { type: 'numbered', text: 'Informe o WhatsApp no formato internacional (ex.: +5532999000000) e marque Habilitar WhatsApp se ele puder enviar solicitações de estoque.' },
    { type: 'numbered', text: 'Salve. O acesso é ativado pelo e-mail cadastrado com conta Google verificada.' },

    // --------------------------------------------------------------------- 7
    { type: 'h1', text: '7. WhatsApp e inteligência artificial' },

    { type: 'h2', text: '7.1 Como o fluxo funciona na prática' },
    {
      type: 'flow',
      steps: [
        'O vendedor envia texto ou áudio para o número da Agro Real conectado ao WhatsApp.',
        'O sistema recebe a mensagem e confere a identidade do remetente pelo número cadastrado.',
        'Se for áudio, ele é transcrito automaticamente em texto.',
        'A inteligência artificial interpreta a mensagem e identifica a intenção: movimentação, pedido ou consulta.',
        'Os dados são conferidos contra o catálogo real de produtos e podem gerar avisos de ambiguidade.',
        'A proposta é registrada como pendente e fica disponível para o administrador.',
        'O administrador confere, corrige se necessário e aprova ou rejeita.',
        'Somente após a aprovação a movimentação de estoque (ou o pedido) é registrada.',
      ],
    },
    {
      type: 'note',
      title: 'Regra essencial',
      text: 'A inteligência artificial NUNCA altera o estoque diretamente. Ela apenas propõe. Toda alteração exige aprovação de um administrador autorizado.',
    },

    { type: 'h2', text: '7.2 Exemplos de mensagens (fictícios)' },
    {
      type: 'table',
      headers: ['Mensagem enviada', 'Interpretação esperada'],
      rows: [
        ['"Saíram 5 sacos de milho para o cliente João."', 'Movimentação de saída, produto milho, quantidade 5, cliente João.'],
        ['"Recebi 20 unidades do bico injetor verde."', 'Movimentação de entrada, 20 unidades.'],
        ['"Vendi 3 galões de clorogel por 150 reais cada."', 'Venda identificada: gera proposta de pedido com o item e o cliente/preço.'],
        ['"Pedido de 2 bicos verdes e 1 mangueira para a Fazenda Boa Vista."', 'Pedido com dois itens: bico verde (2) e mangueira (1).'],
        ['"Qual o preço do clorogel?"', 'Consulta de informação: não gera proposta de estoque.'],
      ],
    },

    { type: 'h2', text: '7.3 Mensagens ambíguas e como corrigir' },
    {
      type: 'table',
      headers: ['Situação', 'O que o sistema faz', 'Como proceder'],
      rows: [
        ['Produto não identificado', 'Marca aviso de ambiguidade', 'O administrador seleciona o produto correto na tela de revisão.'],
        ['Vários produtos parecidos', 'Lista de candidatos, sem escolher sozinho', 'Escolher o item certo entre os candidatos.'],
        ['Quantidade ausente', 'Não inventa quantidade', 'O administrador informa a quantidade antes de aprovar.'],
        ['Mensagem incompreensível', 'Propõe esclarecimento', 'O vendedor responde complementando os dados (a resposta é anexada à mesma proposta, dentro de 30 minutos).'],
        ['Áudio sem fala compreensível', 'Registra falha com o motivo', 'O vendedor deve reenviar um áudio mais claro ou digitar.'],
      ],
    },

    { type: 'h2', text: '7.4 Cuidados com nomes, unidades e quantidades' },
    { type: 'bullet', text: 'Fale o nome do produto como está no cadastro, se possível citando o código.' },
    { type: 'bullet', text: 'Informe sempre a unidade quando ela não for óbvia ("5 sacos", "2 litros", "3 caixas").' },
    { type: 'bullet', text: 'Evite mensagens com muitos assuntos: envie uma operação por mensagem.' },
    { type: 'bullet', text: 'Para pedidos com vários itens, diga "pedido" e liste cada item com a quantidade.' },

    { type: 'h2', text: '7.5 Revisão e aprovação (administrador)' },
    {
      type: 'p',
      text: 'Abra Solicitações de Estoque via WhatsApp. A tela tem abas por status (Pendentes, Esclarecimento, Falhas, Aprovadas, Rejeitadas, Todas) e a trilha de Auditoria.',
    },
    { type: 'numbered', text: 'Confira o texto original ou a transcrição do áudio.' },
    { type: 'numbered', text: 'Confira a interpretação da IA e os avisos de ambiguidade.' },
    { type: 'numbered', text: 'Corrija produto, operação, quantidade, depósito, cliente e itens do pedido quando necessário.' },
    { type: 'numbered', text: 'Clique em aprovar e confirme na janela de confirmação explícita.' },
    { type: 'numbered', text: 'Para recusar, clique em rejeitar e escreva o motivo (obrigatório, mínimo de 3 caracteres).' },
    {
      type: 'note',
      title: 'Antes de aprovar, pergunte-se',
      text: 'O produto é este mesmo? A quantidade confere? É saída, entrada, ajuste ou pedido? O cliente do pedido está correto? O saldo disponível permite a saída?',
    },

    { type: 'h2', text: '7.6 Verificando a conexão e falhas' },
    { type: 'bullet', text: 'O número conectado precisa manter o WhatsApp ativo; se a sessão cair, o sistema para de receber mensagens.' },
    { type: 'bullet', text: 'Se um áudio ou mensagem não chegar, verifique: o número do remetente está cadastrado com WhatsApp habilitado? A sessão está conectada? O vendedor enviou para o número correto?' },
    { type: 'bullet', text: 'Mensagens de números não cadastrados são bloqueadas e registradas para análise, sem alterar o estoque.' },
    { type: 'bullet', text: 'Se a interpretação da IA falhar, a proposta é registrada como Falha com o motivo; nada é baixado do estoque.' },

    {
      type: 'note',
      title: 'Atenção',
      text: 'A IA pode errar a interpretação. Confira sempre os dados antes de aprovar. O envio de uma mensagem NÃO é confirmação automática de registro: só a aprovação administrativa efetiva a operação.',
    },

    // --------------------------------------------------------------------- 8
    { type: 'h1', text: '8. Relatórios e exportações' },

    { type: 'h2', text: '8.1 Relatórios disponíveis' },
    {
      type: 'p',
      text: 'Em Relatórios, escolha o tipo desejado. Entre os disponíveis estão:',
    },
    { type: 'bullet', text: 'Resumo do período, por vendedor, por vendedor com comissão e categorias versus metas.' },
    { type: 'bullet', text: 'Por canal comercial, volume físico em toneladas/litros e auditoria de formação de preço.' },
    { type: 'bullet', text: 'Entregas parciais pendentes e inconsistências legadas.' },
    { type: 'bullet', text: 'Por produto, por categoria, por classificação e por cliente.' },
    { type: 'bullet', text: 'Fila de faturamento, cancelados/devolvidos e extrato de movimentações.' },
    { type: 'bullet', text: 'Posição de estoque, estoque mínimo e produtos sem giro.' },

    { type: 'h2', text: '8.2 Filtros e parâmetros' },
    {
      type: 'p',
      text: 'Use o período (data inicial e final) e, quando aplicável, o filtro por vendedor. O relatório só é gerado após a escolha dos parâmetros; o período consultado é impresso no documento exportado.',
    },

    { type: 'h2', text: '8.3 Gerando e exportando' },
    { type: 'numbered', text: 'Selecione o tipo de relatório e o período.' },
    { type: 'numbered', text: 'Confira a tabela na tela.' },
    { type: 'numbered', text: 'Clique em gerar PDF, exportar Excel (.xlsx) ou CSV.' },
    { type: 'numbered', text: 'O arquivo é baixado pelo navegador e pode ser salvo ou compartilhado.' },

    { type: 'h2', text: '8.4 Interpretando os números' },
    { type: 'bullet', text: 'Pedidos x faturado: carteira registrada não é receita realizada.' },
    { type: 'bullet', text: 'Estoque: físico, reservado e disponível são campos distintos.' },
    { type: 'bullet', text: 'Confira as unidades de cada coluna e o período antes de comparar relatórios.' },

    { type: 'h2', text: '8.5 Boas práticas de apresentação' },
    { type: 'bullet', text: 'Gere sempre o mesmo período ao comparar dois relatórios.' },
    { type: 'bullet', text: 'Imprima o PDF com o período visível no cabeçalho.' },
    { type: 'bullet', text: 'Archive os relatórios mensais em pasta organizada por ano e mês.' },

    { type: 'h2', text: '8.6 Importação de planilhas' },
    {
      type: 'p',
      text: 'Em Importar & Exportar Excel, baixe o modelo, preencha e envie o arquivo. O sistema exibe uma prévia com erros e duplicidades antes de qualquer gravação; só após sua confirmação os dados são salvos. Há modelos para produtos, clientes e estoque inicial.',
    },

    // --------------------------------------------------------------------- 9
    { type: 'h1', text: '9. Erros frequentes e solução de problemas' },
    {
      type: 'table',
      headers: ['Sintoma', 'Causa provável', 'O que verificar', 'Quando pedir suporte'],
      rows: [
        ['Não consigo entrar', 'Conta Google não autorizada ou e-mail não verificado', 'Use a conta cadastrada; confirme com o administrador', 'Se o e-mail já está cadastrado e o erro persistir'],
        ['Tela de acesso restrito', 'Perfil sem permissão para o módulo', 'Seu perfil de acesso (vendedor, estoquista, faturamento)', 'Se precisar de uma permissão adicional'],
        ['Produto não encontrado', 'Nome citado difere do cadastro', 'Nome exato, código interno ou SKU', 'Se o produto realmente não existir no catálogo'],
        ['Saldo incorreto', 'Movimentação lançada errada ou reserva ativa', 'Histórico do produto e pedidos em aberto', 'Se o histórico não explicar a diferença (não ajuste por conta própria)'],
        ['Mensagem do WhatsApp não processada', 'Número não cadastrado, sessão desconectada ou falha da IA', 'Cadastro do número com WhatsApp habilitado; conexão da sessão', 'Se o número está correto e a falha se repetir'],
        ['IA indisponível', 'Serviço de interpretação fora do ar', 'Nada a fazer no celular; aguarde', 'Se ocorrer por muitas horas'],
        ['Áudio não transcrito', 'Áudio inaudível ou serviço de transcrição indisponível', 'Reenviar um áudio mais claro ou digitar', 'Se todos os áudios falharem'],
        ['Operação pendente', 'Aguardando aprovação do administrador', 'A tela de Solicitações do WhatsApp', 'Se o administrador já aprovou e nada mudou'],
        ['Relatório não gera', 'Período sem dados ou erro de sessão', 'Trocar o período; recarregar a página', 'Se falhar em todos os períodos'],
        ['Problema de conexão', 'Internet instável', 'Reconectar a rede e recarregar', 'Se outros sites funcionarem e o sistema não'],
      ],
    },
    {
      type: 'note',
      title: 'O que NÃO fazer',
      text: 'Não tente corrigir saldo de estoque por conta própria, não compartilhe senhas e não aprove solicitações do WhatsApp sem conferir os dados.',
    },

    // --------------------------------------------------------------------- 10
    { type: 'h1', text: '10. Segurança e boas práticas' },
    { type: 'bullet', text: 'Use uma conta individual: nunca compartilhe logins.' },
    { type: 'bullet', text: 'Mantenha sua conta Google protegida com senha forte e verificação em duas etapas.' },
    { type: 'bullet', text: 'Confira produto, quantidade, operação e cliente antes de aprovar qualquer solicitação da IA.' },
    { type: 'bullet', text: 'Trate relatórios exportados como documentos internos: eles contêm dados comerciais e de clientes.' },
    { type: 'bullet', text: 'Comunique imediatamente qualquer movimentação suspeita ao administrador.' },
    { type: 'bullet', text: 'Saia da conta ao usar computadores compartilhados.' },
    {
      type: 'note',
      title: 'Limitações das integrações',
      text: 'O recebimento de mensagens depende do WhatsApp e dos serviços de transcrição e interpretação estarem disponíveis. O sistema registra as falhas e nunca efetiva operações sem aprovação, mesmo quando uma integração falha.',
    },

    // --------------------------------------------------------------------- 11
    { type: 'h1', text: '11. Rotina recomendada de operação' },

    { type: 'h2', text: '11.1 Abertura do expediente' },
    { type: 'check', text: 'Acessar o sistema com sua conta e confirmar o perfil correto.' },
    { type: 'check', text: 'Conferir no dashboard se os indicadores carregaram (dados do dia).' },
    { type: 'check', text: 'Administrador: conferir se a sessão do WhatsApp está conectada (seção de solicitações).' },
    { type: 'check', text: 'Verificar pedidos e solicitações pendentes deixados do dia anterior.' },

    { type: 'h2', text: '11.2 Conferência de estoque' },
    { type: 'check', text: 'Listar produtos abaixo do mínimo no dashboard.' },
    { type: 'check', text: 'Conferir as entradas e saídas registradas no dia anterior.' },
    { type: 'check', text: 'Confirmar que as reservas de pedidos ativos explicam a diferença entre físico e disponível.' },

    { type: 'h2', text: '11.3 Revisão de pedidos e operações pendentes' },
    { type: 'check', text: 'Abrir as Solicitações de Estoque via WhatsApp e tratar as Pendentes.' },
    { type: 'check', text: 'Corrigir dados ambíguos antes de aprovar.' },
    { type: 'check', text: 'Rejeitar com motivo o que estiver incorreto.' },
    { type: 'check', text: 'Verificar as propostas em Falha e o motivo registrado.' },

    { type: 'h2', text: '11.4 Conferência das movimentações do dia' },
    { type: 'check', text: 'Abrir Estoque e o extrato de movimentações do dia.' },
    { type: 'check', text: 'Conferir documento de referência e justificativa de cada ajuste.' },
    { type: 'check', text: 'Conferir a fila de faturamento e os pedidos aguardando documento fiscal.' },

    { type: 'h2', text: '11.5 Fechamento do expediente' },
    { type: 'check', text: 'Zerar pendências ou registrar o que ficou para o próximo dia.' },
    { type: 'check', text: 'Gerar/arquivar o resumo do dia, se necessário.' },
    { type: 'check', text: 'Sair da conta se o computador for compartilhado.' },

    // --------------------------------------------------------------------- 12
    { type: 'h1', text: '12. Glossário e suporte' },

    { type: 'h2', text: '12.1 Glossário' },
    {
      type: 'table',
      headers: ['Termo', 'Definição'],
      rows: [
        ['Entrada', 'Movimentação que aumenta o saldo físico (recebimento, devolução, ajuste positivo).'],
        ['Saída', 'Movimentação que reduz o saldo físico (saída autorizada ou baixa por faturamento).'],
        ['Reserva', 'Quantidade comprometida com pedidos ativos; não é baixa definitiva.'],
        ['Saldo físico', 'Quantidade real no depósito.'],
        ['Saldo disponível', 'Físico menos reservado.'],
        ['Movimentação', 'Registro imutável de uma alteração de estoque.'],
        ['Pedido', 'Documento comercial com cliente, vendedor e itens.'],
        ['Faturamento', 'Etapa que emite o documento fiscal e baixa o estoque.'],
        ['Transcrição', 'Conversão do áudio em texto.'],
        ['Interpretação', 'Extração dos dados da mensagem feita pela IA.'],
        ['Proposta', 'Sugestão de operação aguardando aprovação.'],
        ['Aprovação', 'Decisão do administrador que autoriza a efetivação.'],
        ['Ambiguidade', 'Informação incerta que exige conferência manual.'],
      ],
    },

    { type: 'h2', text: '12.2 Como solicitar suporte' },
    {
      type: 'p',
      text: 'Ao relatar um problema, informe: o que você tentou fazer, a mensagem de erro exibida, a data e hora, o módulo da tela e, se possível, um print da tela. NUNCA envie sua senha, tokens ou códigos de acesso.',
    },
    {
      type: 'note',
      title: 'Canal de suporte',
      text: 'WhatsApp/telefone: (32) 99838-8893.',
    },
  ],
};

// ===========================================================================
// GUIA RÁPIDO (2 a 4 páginas)
// ===========================================================================

export const QUICK_GUIDE: DocDefinition = {
  meta: {
    title: 'Guia Rápido',
    subtitle:
      'Consulta diária: acessos, envio pelo WhatsApp, revisão de solicitações, estoque e relatórios em poucos passos.',
    version: VERSION,
    issuedAt: ISSUED_AT,
    fileNameBase: 'guia-rapido-agro-real',
    includeToc: false,
  },
  blocks: [
    { type: 'h1', text: 'Guia Rápido de Operação' },

    { type: 'h2', text: '1. Entrar no sistema' },
    { type: 'numbered', text: 'Abra o endereço do sistema no navegador.' },
    { type: 'numbered', text: 'Clique em Entrar com Google e escolha sua conta autorizada.' },
    { type: 'numbered', text: 'Use o menu lateral para navegar entre os módulos do seu perfil.' },

    { type: 'h2', text: '2. Vendedor: enviando pelo WhatsApp' },
    { type: 'numbered', text: 'Envie texto ou áudio para o número da Agro Real conectado (somente do número cadastrado).' },
    { type: 'numbered', text: 'Fale uma operação por mensagem: produto, quantidade, unidade e cliente.' },
    { type: 'numbered', text: 'Exemplos: "Saíram 5 sacos de milho para o João" · "Pedido de 2 bicos verdes e 1 mangueira para a Fazenda Boa Vista".' },
    { type: 'numbered', text: 'Aguarde a confirmação. Nada é baixado do estoque sem aprovação.' },

    { type: 'h2', text: '3. Administrador: revisando solicitações' },
    { type: 'numbered', text: 'Abra Solicitações de Estoque via WhatsApp.' },
    { type: 'numbered', text: 'Confira texto/transcrição, interpretação e avisos.' },
    { type: 'numbered', text: 'Corrija produto, operação, quantidade, cliente ou itens quando necessário.' },
    { type: 'numbered', text: 'Aprove com confirmação explícita ou rejeite com motivo.' },
    { type: 'note', title: 'Sempre confira', text: 'A IA pode errar. Produto, quantidade, operação e cliente devem ser conferidos antes da aprovação.' },

    { type: 'h2', text: '4. Estoque em poucos passos' },
    { type: 'numbered', text: 'Menu Estoque (Estoquista/Administrador).' },
    { type: 'numbered', text: 'Escolha a operação: entrada, saída, transferência, ajuste ou implantação inicial.' },
    { type: 'numbered', text: 'Selecione o produto, informe quantidade, documento e justificativa.' },
    { type: 'numbered', text: 'Confirme e confira o novo saldo no histórico.' },
    { type: 'note', text: 'O sistema bloqueia saídas maiores que o saldo disponível e nunca deixa o estoque negativo.' },

    { type: 'h2', text: '5. Pedidos' },
    { type: 'numbered', text: 'Novo Pedido → cliente → itens e quantidades → condição de pagamento.' },
    { type: 'numbered', text: 'Envie (reserva estoque) ou salve como rascunho.' },
    { type: 'numbered', text: 'Acompanhe o status em Pedidos; o faturamento é feito na fila fiscal.' },

    { type: 'h2', text: '6. Relatórios' },
    { type: 'numbered', text: 'Relatórios → escolha o tipo → período/vendedor.' },
    { type: 'numbered', text: 'Confira na tela e exporte em PDF, Excel ou CSV.' },

    { type: 'h2', text: '7. Solução rápida' },
    {
      type: 'table',
      headers: ['Problema', 'Ação'],
      rows: [
        ['Acesso restrito', 'Confirme o perfil com o administrador.'],
        ['Produto não encontrado', 'Cite o nome exato ou o código do catálogo.'],
        ['WhatsApp não processa', 'Verifique se o número está cadastrado e a sessão conectada.'],
        ['IA indisponível', 'Tente novamente mais tarde; nada é alterado sem aprovação.'],
        ['Operação pendente', 'Aguarde a aprovação do administrador.'],
        ['Saldo estranho', 'Consulte o histórico; não ajuste por conta própria.'],
      ],
    },

    { type: 'h2', text: '8. Regras de ouro' },
    { type: 'check', text: 'A IA propõe; o administrador aprova.' },
    { type: 'check', text: 'Pedido registrado não significa estoque baixado.' },
    { type: 'check', text: 'Nunca compartilhe sua senha.' },
    { type: 'check', text: 'Em caso de dúvida, pergunte antes de aprovar.' },

    { type: 'h2', text: '9. Suporte' },
    { type: 'p', text: 'WhatsApp/telefone: (32) 99838-8893.' },
  ],
};

// ===========================================================================
// CHECKLIST OPERACIONAL
// ===========================================================================

export const OPERATIONAL_CHECKLIST: DocDefinition = {
  meta: {
    title: 'Checklist Operacional',
    subtitle:
      'Abertura, conferência e fechamento do expediente para a equipe da Agro Real Gestão. Imprima e use diariamente.',
    version: VERSION,
    issuedAt: ISSUED_AT,
    fileNameBase: 'checklist-operacional-agro-real',
    includeToc: false,
  },
  blocks: [
    { type: 'h1', text: 'Checklist Operacional Diário' },
    { type: 'p', text: 'Responsável: ______________________   Data: ____/____/______   Turno: ____________' },

    { type: 'h2', text: 'A. Abertura do expediente' },
    { type: 'check', text: 'Acessei o sistema com minha conta Google autorizada.' },
    { type: 'check', text: 'O dashboard carregou os indicadores do período correto.' },
    { type: 'check', text: 'Administrador: a sessão do WhatsApp está conectada.' },
    { type: 'check', text: 'Vi pendências deixadas do dia anterior.' },

    { type: 'h2', text: 'B. Conferência de estoque' },
    { type: 'check', text: 'Consultei os produtos abaixo do estoque mínimo.' },
    { type: 'check', text: 'Confirmei as entradas e saídas do dia anterior.' },
    { type: 'check', text: 'As reservas de pedidos explicam a diferença entre físico e disponível.' },

    { type: 'h2', text: 'C. Solicitações do WhatsApp' },
    { type: 'check', text: 'Abri a tela Solicitações de Estoque via WhatsApp.' },
    { type: 'check', text: 'Tratei todas as propostas Pendentes.' },
    { type: 'check', text: 'Corrigi dados ambíguos antes de aprovar.' },
    { type: 'check', text: 'Rejeitei com motivo as propostas incorretas.' },
    { type: 'check', text: 'Verifiquei as propostas em Falha e seus motivos.' },

    { type: 'h2', text: 'D. Pedidos e faturamento' },
    { type: 'check', text: 'Conferi pedidos aguardando análise/disponibilidade.' },
    { type: 'check', text: 'Fila de faturamento conferida (documento fiscal/protocolo quando faturado).' },
    { type: 'check', text: 'Entregas parciais pendentes verificadas.' },

    { type: 'h2', text: 'E. Movimentações do dia' },
    { type: 'check', text: 'Cada ajuste de inventário tem justificativa e documento.' },
    { type: 'check', text: 'Nenhum saldo negativo foi forçado.' },
    { type: 'check', text: 'Divergências foram comunicadas ao administrador (não ajustadas por conta própria).' },

    { type: 'h2', text: 'F. Fechamento do expediente' },
    { type: 'check', text: 'Pendências zeradas ou registradas para o próximo dia.' },
    { type: 'check', text: 'Relatórios do dia arquivados, se necessário.' },
    { type: 'check', text: 'Saí da conta (computador compartilhado).' },

    { type: 'h2', text: 'Observações do dia' },
    { type: 'p', text: '____________________________________________________________________________________' },
    { type: 'p', text: '____________________________________________________________________________________' },
    { type: 'p', text: 'Assinatura do responsável: ______________________________________________' },
  ],
};
