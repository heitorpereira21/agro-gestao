# Agro Real Gestão

Sistema web integrado de gestão comercial, pedidos móveis, controle atômico de estoque e fila de faturamento desenvolvido para **Agro Real Comércio e Representação Agropecuária** (Revendedor autorizado **DELAVAL** · Representante comercial **CRV LAGOA** · Rodovia BR-040, KM 794, Juiz de Fora — MG · `(32) 99955-8451`).

---

## 1. Visão Geral da Arquitetura

A aplicação foi estruturada com separação clara entre **interface (`src/views`, `src/components`)**, **regras de negócio e validação (`src/domain`)** e **acesso transacional a dados (`src/services`)**:

- **Frontend & UI**: React 19 + TypeScript + Tailwind CSS v4 + primitivos compatíveis com `shadcn/ui`, `React Hook Form`, `Zod` e `Recharts`.
- **Persistência & Segurança**: Firebase Authentication (sessões verificadas via Google OAuth) + Cloud Firestore com transações atômicas (`runTransaction`) e regras de segurança `firestore.rules` validadas no servidor.
- **Precisão Monetária**: Todos os cálculos de preços, descontos, subtotais, limites de crédito e relatórios utilizam aritmética inteira exata em **centavos (`integer cents`)**, evitando erros de ponto flutuante.
- **Planilhas & Documentos**: Importação validada com pré-visualização obrigatória (`.xlsx` / `.csv` via `SheetJS`) e exportação gerencial em Excel, CSV e PDF (`jsPDF` + `jspdf-autotable`).

---

## 2. Perfis de Acesso (RBAC)

As permissões são verificadas tanto na camada de domínio quanto nas regras de segurança do banco de dados (`firestore.rules`):

1. **Administrador (`ADMINISTRADOR`)**: Acesso integral a cadastros, custos restritos de aquisição (`product_costs`), cadastro dos 4 vendedores sem alteração de código, estoque, aprovação/faturamento, auditoria imutável (`audit_logs`) e parâmetros operacionais.
2. **Vendedor (`VENDEDOR`)**: Acesso ao próprio painel, consulta ao catálogo comercial (sem acesso a custos de aquisição), clientes autorizados na carteira, emissão rápida de pedidos pelo celular e acompanhamento de status.
3. **Estoquista (`ESTOQUISTA`)**: Implantação de estoque inicial após contagem física, entradas por recebimento, saídas operacionais autorizadas, transferências entre depósitos, ajustes de inventário com justificativa obrigatória e alertas de reposição.
4. **Faturamento (`FATURAMENTO`)**: Fila dedicada de pedidos encaminhados, conferência comercial, registro de número/chave de documento fiscal (Agro Real) ou protocolo da representada/terceiro (ex: CRV Lagoa), devolução para correção e conclusão.

---

## 3. Classificações Operacionais de Produto

Cada item do catálogo orienta automaticamente o comportamento de estoque e faturamento:

- `ESTOQUE_PROPRIO`: Controla saldo físico na Matriz BR-040, exige conferência inicial explícita, reserva saldo no envio do pedido, libera reserva automaticamente em cancelamentos/devoluções e realiza baixa definitiva no faturamento.
- `SOB_ENCOMENDA`: Registra demanda comercial encaminhada para compra junto ao fabricante sem gerar estoque negativo.
- `REPRESENTACAO`: Produtos comercializados por representação (ex: genética CRV Lagoa). **Nunca movimentam ou abatem o estoque físico da Agro Real** e exigem protocolo de encaminhamento no faturamento.
- `TERCEIRO`: Produtos fornecidos/faturados diretamente por parceiro terceiro, mantendo rastreabilidade comercial sem impactar o saldo físico próprio.

---

## 4. Instalação, Configuração e Execução Local

### Pré-requisitos
- Node.js `>= 20.x` e `npm`.
- Projeto Firebase provisionado (`firebase-applet-config.json` na raiz do projeto).

### Comandos
```bash
# 1. Instalar dependências
npm install

# 2. Executar ambiente de desenvolvimento (porta 3000)
npm run dev

# 3. Executar suíte automatizada de testes (regras de negócio, RBAC, estoque, concorrência e importação)
npx vitest run

# 4. Auditar regras de segurança do banco
npx eslint firestore.rules

# 5. Gerar build de produção
npm run build
```

---

## 5. Roteiro de Implantação Real e Backup

1. **Limpeza de Dados de Demonstração**: Caso o administrador tenha utilizado o botão *Carregar Cenário [EXEMPLO]* para homologação, acione *Limpar para Implantação Real* na barra superior para remover todos os registros `[EXEMPLO]`.
2. **Cadastro da Equipe Comercial**: Em **Usuários & Vendedores**, cadastre os 4 vendedores da Agro Real, o estoquista e o analista de faturamento informando os e-mails Google que utilizarão no login.
3. **Carga de Catálogo e Clientes**: Em **Importar & Exportar Excel**, baixe os modelos padronizados `.xlsx`, preencha os cadastros reais, revise o relatório de pré-visualização e confirme a gravação.
4. **Implantação do Estoque Inicial**: Realize a contagem física no galpão da BR-040 KM 794 e lance os saldos reais via **Controle de Estoque -> Implantação de Estoque Inicial** ou planilha de inventário inicial.
5. **Rotina de Backup e Restauração**:
   - **Backup Gerenciado em Nuvem**: Execute periodicamente `gcloud firestore export gs://[BUCKET_BACKUP_AGRO_REAL]` e habilite Point-in-Time Recovery (PITR) no console Google Cloud/Firebase.
   - **Contingência Operacional em Planilha**: Em **Parâmetros & Implantação**, utilize *Exportar Cópias de Contingência (.xlsx)* para baixar instantaneamente produtos, saldos, carteira de clientes, pedidos e razão de movimentações.
